import type { AgentStep } from "@/lib/generated/prisma/client"; import { prisma } from "@/lib/db"; import { readySteps, type PlanStep, type StepStatus } from "./planner"; import { appendEventTx } from "./events"; import { validateCheckpoint, type AgentCheckpoint } from "./checkpoint";
export const MAX_ACTIVE_STEPS=1; const TERMINAL_STEP=new Set(["completed","failed","blocked","cancelled"]); const FAILED_STEP=new Set(["failed","blocked","cancelled"]);
function list(value:string):string[]{try{const v=JSON.parse(value) as unknown;return Array.isArray(v)?v.filter((x):x is string=>typeof x==="string"):[];}catch{return[];}}
export function toPlanStep(step:AgentStep):PlanStep&{status:StepStatus}{let metadata:{toolName?:string|null;args?:unknown;safety?:PlanStep["safety"];timeoutMs?:number}={};try{const parsed=JSON.parse(step.inputJson??"{}");if(parsed&&typeof parsed==="object")metadata=parsed;}catch{}return{id:step.idempotencyKey,order:step.order,title:step.title,description:step.description,dependsOn:list(step.dependsOnStepIds),expectedOutput:step.expectedOutput??"",requiredTools:list(step.requiredTools),approvalClass:step.approvalRequired?"sensitive":"read-only",approvalRequired:step.approvalRequired,successCriteria:list(step.successCriteria),maxAttempts:step.maxAttempts,toolName:metadata.toolName??null,input:metadata.args??null,safety:metadata.safety??(step.approvalRequired?"non_idempotent":"idempotent"),timeoutMs:metadata.timeoutMs,status:step.status as StepStatus};}
export interface BoundedSchedule {ready:string[];blocked:string[];active:number;remainingSteps:number}
export function resolveBoundedSchedule(steps:Array<PlanStep&{status:StepStatus}>,maxSteps=50,maxActive=MAX_ACTIVE_STEPS):BoundedSchedule{const completed=steps.filter(s=>s.status==="completed").map(s=>s.id);const failed=steps.filter(s=>FAILED_STEP.has(s.status)).map(s=>s.id);const active=steps.filter(s=>s.status==="in_progress"||s.status==="awaiting_approval").length;const completedCount=completed.length;const remainingSteps=Math.max(0,maxSteps-completedCount);const capacity=Math.max(0,Math.min(maxActive-active,remainingSteps));const eligible=readySteps(steps.filter(s=>!TERMINAL_STEP.has(s.status)&&s.status!=="ready"||s.status==="ready"),completed,failed).filter(id=>{const s=steps.find(x=>x.id===id)!;return s.status==="pending"||s.status==="ready";});const blocked=steps.filter(s=>!TERMINAL_STEP.has(s.status)&&!eligible.includes(s.id)&&s.status!=="in_progress"&&s.dependsOn.some(d=>failed.includes(d))).map(s=>s.id);return{ready:eligible.slice(0,capacity),blocked,active,remainingSteps};}
export interface ScheduleClaim {taskId:string;ownerUserId:string;workerId:string;fencingToken:string;executionRevision:number;resumeReady?:boolean}
/** Persisted no-dispatch scheduling. No tool/provider/worker invocation. */
export async function scheduleNextReadyStep(claim:ScheduleClaim):Promise<{scheduled:string|null;schedule:BoundedSchedule}>{return prisma.$transaction(async tx=>{
 const taskLocked=await tx.agentTask.updateMany({where:{id:claim.taskId,userId:claim.ownerUserId,leaseToken:claim.fencingToken,leaseOwner:claim.workerId,executionRevision:claim.executionRevision,leaseExpiresAt:{gt:new Date()},status:{in:["READY","RUNNING"]}},data:{eventSequence:{increment:0}}});
 if(taskLocked.count!==1)throw new Error("STALE_WORKER");
 const task=await tx.agentTask.findFirstOrThrow({where:{id:claim.taskId,userId:claim.ownerUserId,leaseToken:claim.fencingToken,leaseOwner:claim.workerId,executionRevision:claim.executionRevision}});
 const rows=await tx.agentStep.findMany({where:{taskId:task.id},orderBy:[{order:"asc"},{id:"asc"}]});
 const schedule=resolveBoundedSchedule(rows.map(toPlanStep),task.maxSteps);
 const stepKey=schedule.ready[0]??null;
 let scheduled:string|null=null;
 if(stepKey){
  const row=rows.find(r=>r.idempotencyKey===stepKey)!;
  const claimed=row.status === "ready" ? { count: claim.resumeReady ? 1 : 0 } : await tx.agentStep.updateMany({where:{id:row.id,taskId:task.id,status:"pending"},data:{status:"ready"}});
  if(claimed.count===1){
   scheduled=stepKey;
   if (row.status !== "ready") await appendEventTx(tx,{...claim,stepId:row.id,type:"scheduler.ready",idempotencyKey:`scheduler.ready:${row.id}:${claim.executionRevision}`,payload:{stepId:stepKey,dispatched:false},conversationId:task.conversationId});
  }
 }
 const previous=safeCheckpoint(task.checkpointJson);
 const checkpoint=validateCheckpoint({...previous,taskState:task.status,currentStepId:scheduled??previous.currentStepId,attempt:previous.attempt,completedDependencies:rows.filter(r=>r.status==="completed").map(r=>r.idempotencyKey),executionRevision:claim.executionRevision,validatedOutputReferences:previous.validatedOutputReferences,recovery:previous.recovery},claim.executionRevision);
 await tx.agentTask.update({where:{id:task.id},data:{checkpointJson:JSON.stringify(checkpoint)}});
 return{scheduled,schedule};
},{maxWait:10_000,timeout:15_000});}
function safeCheckpoint(value:string|null):AgentCheckpoint{if(!value)return{taskState:"READY",currentStepId:null,attempt:0,completedDependencies:[],executionRevision:0,validatedOutputReferences:[],recovery:{safeResume:true,sideEffectUncertain:false,requiresReconciliation:false}};try{const raw=JSON.parse(value) as Partial<AgentCheckpoint>;return validateCheckpoint(raw,raw.executionRevision??0);}catch{return{taskState:"READY",currentStepId:null,attempt:0,completedDependencies:[],executionRevision:0,validatedOutputReferences:[],recovery:{safeResume:false,sideEffectUncertain:false,requiresReconciliation:true}};}}
