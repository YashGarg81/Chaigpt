import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { canTransitionStep, canTransitionTask, normalizeLegacyTaskState, type AgentTaskState } from "./state-machine";
import { validatePlan, type StepStatus, type StructuredAgentPlan } from "./planner";
const IDEMPOTENCY_TARGET = /AgentTask_userId_idempotencyKey_key|userId.*idempotencyKey|idempotencyKey.*userId/i;
const code=(e:unknown)=>typeof e==="object"&&e!==null&&"code" in e?String((e as {code:unknown}).code):"";
const target=(e:unknown)=>{const t=(e as {meta?:{target?:unknown}})?.meta?.target;return Array.isArray(t)?t.join(","):String(t??"");};
const FENCED_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 } as const;
export function isAgentTaskIdempotencyConflict(error:unknown):boolean{return code(error)==="P2002"&&(!target(error)||IDEMPOTENCY_TARGET.test(target(error)));}
export class AgentPersistenceError extends Error {constructor(public readonly code:"IDEMPOTENCY_CONFLICT"|"NOT_FOUND"|"INVALID_TRANSITION"|"STALE_WORKER"|"UNIQUE_CONSTRAINT",message:string){super(message);this.name="AgentPersistenceError";}}
export interface CreateDurableTaskInput {userId:string;agent:string;plan:unknown;availableTools?:readonly string[];idempotencyKey?:string;conversationId?:string|null;planAudit?:{provider:string;model?:string;latencyMs?:number};}
function sameLogicalTask(task:{agent:string;objective:string;stepsJson:string},input:{agent:string;plan:StructuredAgentPlan}){if(task.agent!==input.agent||task.objective!==input.plan.goal)return false;try{const saved=JSON.parse(task.stepsJson) as unknown;return JSON.stringify(saved)===JSON.stringify(input.plan.steps);}catch{return false;}}

/** Atomically persists one validated plan; per-user idempotency is database-enforced. */
export async function createDurableTask(input:CreateDurableTaskInput){
 if(!input.userId||!input.agent||input.agent.length>100)throw new AgentPersistenceError("NOT_FOUND","Authenticated owner and agent are required");
 const validated=validatePlan(input.plan,input.availableTools);if(!validated.valid)throw new AgentPersistenceError("INVALID_TRANSITION",validated.errors.join("; "));
 const plan=validated.plan;const key=input.idempotencyKey?.trim()||crypto.randomUUID();if(key.length>200)throw new AgentPersistenceError("IDEMPOTENCY_CONFLICT","idempotencyKey too long");
 const existing=await prisma.agentTask.findFirst({where:{userId:input.userId,idempotencyKey:key},include:{steps:true}});if(existing){if(!sameLogicalTask(existing,{agent:input.agent,plan}))throw new AgentPersistenceError("IDEMPOTENCY_CONFLICT","Idempotency key already used for a different task");return existing;}
 try{
  return await prisma.$transaction(async tx=>{
   if(input.conversationId){const conversation=await tx.conversation.findFirst({where:{id:input.conversationId,deletedAt:null,OR:[{userId:input.userId},{members:{some:{userId:input.userId,removedAt:null,role:{in:["OWNER","EDITOR"]}}}}]},select:{id:true}});if(!conversation)throw new AgentPersistenceError("NOT_FOUND","Conversation unavailable");}
   const task=await tx.agentTask.create({data:{userId:input.userId,agent:input.agent,objective:plan.goal,status:"READY",stepsJson:JSON.stringify(plan.steps),idempotencyKey:key,conversationId:input.conversationId??null,maxSteps:plan.limits.maxSteps,maxDurationMs:plan.limits.maxDurationMs,maxReplans:plan.limits.maxReplans,checkpointJson:JSON.stringify({constraints:plan.constraints,limits:plan.limits}),eventSequence:0},select:{id:true}});
   await tx.agentStep.createMany({data:plan.steps.map(step=>({id:`${task.id}-${step.id}`,taskId:task.id,order:step.order,title:step.title,description:step.description,status:"pending",dependsOnStepIds:JSON.stringify(step.dependsOn),expectedOutput:step.expectedOutput,requiredTools:JSON.stringify(step.requiredTools),approvalRequired:step.approvalRequired,successCriteria:JSON.stringify(step.successCriteria),maxAttempts:step.maxAttempts,idempotencyKey:step.id,inputJson:JSON.stringify({toolName:step.toolName??null,args:step.input??null,safety:step.safety??"idempotent",timeoutMs:step.timeoutMs??plan.limits.perToolTimeoutMs})}))});
   return tx.agentTask.findFirstOrThrow({where:{id:task.id,userId:input.userId},include:{steps:true}});
  }, { maxWait: 30_000, timeout: 60_000 });
 }catch(error){
  if(isAgentTaskIdempotencyConflict(error)){const winner=await prisma.agentTask.findFirst({where:{userId:input.userId,idempotencyKey:key},include:{steps:true}});if(winner){if(!sameLogicalTask(winner,{agent:input.agent,plan}))throw new AgentPersistenceError("IDEMPOTENCY_CONFLICT","Idempotency key already used for a different task");return winner;}}
  if(code(error)==="P2002")throw new AgentPersistenceError("UNIQUE_CONSTRAINT","Unrelated unique constraint");throw error;
 }
}
export interface ExecutionClaim {taskId:string;ownerUserId:string;workerId:string;leaseMs?:number;expectedRevision?:number;}
/** Single atomic UPDATE: only one current worker can win; expired leases are reclaimable. */
export async function claimExecution(claim:ExecutionClaim){
 const leaseMs=Math.max(1_000,Math.min(claim.leaseMs??30_000,300_000));const now=new Date();const token=crypto.randomUUID();const expires=new Date(now.getTime()+leaseMs);
 const approvedResume=await prisma.agentApproval.findFirst({where:{taskId:claim.taskId,status:"approved"},select:{id:true}});
 const acquired=await prisma.agentTask.updateMany({where:{id:claim.taskId,userId:claim.ownerUserId,status:{notIn:["CANCELLED","COMPLETED","FAILED"]},...(claim.expectedRevision===undefined?{}:{executionRevision:claim.expectedRevision}),OR:[{leaseToken:null},{leaseExpiresAt:null},{leaseExpiresAt:{lte:now}}]},data:{status:"RUNNING",leaseToken:token,leaseOwner:claim.workerId,leaseExpiresAt:expires,...(approvedResume?{}:{executionRevision:{increment:1}}),startedAt:now}});
 if(acquired.count!==1)return null;const task=await prisma.agentTask.findFirst({where:{id:claim.taskId,userId:claim.ownerUserId,leaseToken:token},include:{steps:true}});return task?{...task,fencingToken:token,executionRevision:task.executionRevision,leaseExpiresAt:expires}:null;
}

export type FencedTaskData=Pick<Prisma.AgentTaskUncheckedUpdateManyInput,"checkpointJson"|"resultJson"|"errorCode"|"completedAt"|"cancelRequestedAt"|"pausedAt"|"status">;
/** Fenced task write; token + revision + owner + active state are checked in one UPDATE. */
export async function updateTaskFenced(input:{taskId:string;ownerUserId:string;workerId:string;fencingToken:string;executionRevision:number;data:FencedTaskData}){
 return prisma.$transaction(async tx=>{const current=await tx.agentTask.findFirst({where:{id:input.taskId,userId:input.ownerUserId,leaseToken:input.fencingToken,leaseOwner:input.workerId,executionRevision:input.executionRevision,leaseExpiresAt:{gt:new Date()}}});if(!current)return false;const from=normalizeLegacyTaskState(current.status);const to=typeof input.data.status==="string"?normalizeLegacyTaskState(input.data.status):from;if(!canTransitionTask(from,to,false)&&from!==to)return false;if(TERMINAL.has(from))return false;const result=await tx.agentTask.updateMany({where:{id:input.taskId,userId:input.ownerUserId,leaseToken:input.fencingToken,leaseOwner:input.workerId,executionRevision:input.executionRevision},data:input.data});return result.count===1;}, FENCED_TRANSACTION_OPTIONS);
}
const TERMINAL=new Set<AgentTaskState>(["CANCELLED","COMPLETED","FAILED"]);
export type FencedStepData=Pick<Prisma.AgentStepUncheckedUpdateManyInput,"checkpointJson"|"outputJson"|"errorCode"|"status"|"completedAt"|"startedAt">;
/** Atomic relation-filtered step write + separate current-task validation in same transaction. */
export async function updateStepFenced(input:{taskId:string;stepId:string;ownerUserId:string;workerId:string;fencingToken:string;executionRevision:number;data:FencedStepData}){
 return prisma.$transaction(async tx=>{const task=await tx.agentTask.findFirst({where:{id:input.taskId,userId:input.ownerUserId,leaseToken:input.fencingToken,leaseOwner:input.workerId,executionRevision:input.executionRevision,leaseExpiresAt:{gt:new Date()},status:"RUNNING"},select:{id:true}});if(!task)return false;const currentStep=await tx.agentStep.findFirst({where:{id:input.stepId,taskId:input.taskId},select:{status:true}});if(!currentStep)return false;if(typeof input.data.status==="string"&&!canTransitionStep(currentStep.status as StepStatus,input.data.status as StepStatus,false))return false;const result=await tx.agentStep.updateMany({where:{id:input.stepId,taskId:input.taskId,task:{userId:input.ownerUserId,leaseToken:input.fencingToken,leaseOwner:input.workerId,executionRevision:input.executionRevision}},data:input.data});return result.count===1;}, FENCED_TRANSACTION_OPTIONS);
}
