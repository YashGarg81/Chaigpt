import type { ToolExecutionContext } from "@/features/tools/utils/tool-registry"; import { prisma } from "@/lib/db"; import { appendEventTx, sanitizeEventPayload } from "./events"; import { executeRegisteredTool, type ToolExecutionOutcome } from "./tool-adapter";
import { createExactActionApproval, validateAndConsumeExactApproval } from "./approvals";
import { SENSITIVE_REGISTERED_TOOLS } from "./tool-adapter";
export interface FencedExecution {taskId:string;stepId:string;ownerUserId:string;workerId:string;fencingToken:string;executionRevision:number}
const controllers=new Map<string,AbortController>(); const key=(e:Pick<FencedExecution,"taskId"|"stepId">)=>`${e.taskId}:${e.stepId}`;
export function abortExecutionWorker(taskId:string,stepId?:string|null){for(const [mapKey,controller] of controllers){if(mapKey.startsWith(`${taskId}:`)&&( !stepId || mapKey===`${taskId}:${stepId}`)){controller.abort(new Error("Task paused"));controllers.delete(mapKey);}}}
async function fencedTask(tx:import("@/lib/generated/prisma/client").Prisma.TransactionClient,e:FencedExecution){return tx.agentTask.findFirstOrThrow({where:{id:e.taskId,userId:e.ownerUserId,leaseToken:e.fencingToken,leaseOwner:e.workerId,executionRevision:e.executionRevision,leaseExpiresAt:{gt:new Date()},cancelRequestedAt:null,status:{in:["READY","RUNNING"]}}});}
function toolAllowed(stepRequiredTools:string,toolName:string){try{const tools=JSON.parse(stepRequiredTools) as unknown;return Array.isArray(tools)&&tools.includes(toolName);}catch{return false;}}
/** Persist start + event atomically; atomic ready->in_progress prevents duplicate execution. */
export async function executeRegisteredStepFenced(input:FencedExecution&{toolName:string;args:unknown;context:Omit<ToolExecutionContext,"userId"|"signal">;timeoutMs?:number;signal?:AbortSignal;approvalId?:string}):Promise<ToolExecutionOutcome>{
 const controller=new AbortController();controllers.set(key(input),controller);const combined=AbortSignal.any([...(input.signal?[input.signal]:[]),controller.signal]); let started=false; const startedAt=Date.now();
 try{
  let approvalVerified=false;
  if(SENSITIVE_REGISTERED_TOOLS.has(input.toolName)){
   if(!input.approvalId){
    await createExactActionApproval({taskId:input.taskId,stepId:input.stepId,ownerUserId:input.ownerUserId,workerId:input.workerId,fencingToken:input.fencingToken,executionRevision:input.executionRevision,toolName:input.toolName,actionType:"manage",target:typeof input.args === "object" && input.args !== null && typeof (input.args as Record<string,unknown>).geofenceId === "string" ? (input.args as Record<string,unknown>).geofenceId as string : undefined,args:input.args});
    await prisma.$transaction(async tx=>{
     const task=await tx.agentTask.updateMany({where:{id:input.taskId,userId:input.ownerUserId,leaseToken:input.fencingToken,leaseOwner:input.workerId,executionRevision:input.executionRevision,status:{in:["READY","RUNNING"]}},data:{status:"AWAITING_APPROVAL"}});
     if(task.count!==1)throw new Error("STALE_WORKER");
     const step=await tx.agentStep.updateMany({where:{id:input.stepId,taskId:input.taskId,status:"ready"},data:{status:"awaiting_approval"}});
     if(step.count!==1)throw new Error("DUPLICATE_EXECUTION");
    }, { maxWait: 10_000, timeout: 15_000 });
    return {status:"blocked",error:"Awaiting exact approval",sideEffectUncertain:false,cancellationSupported:false};
   }
   await validateAndConsumeExactApproval({taskId:input.taskId,stepId:input.stepId,ownerUserId:input.ownerUserId,workerId:input.workerId,fencingToken:input.fencingToken,executionRevision:input.executionRevision,approvalId:input.approvalId,toolName:input.toolName,actionType:"manage",target:typeof input.args === "object" && input.args !== null && typeof (input.args as Record<string,unknown>).geofenceId === "string" ? (input.args as Record<string,unknown>).geofenceId as string : undefined,args:input.args});
   approvalVerified=true;
  }
  let duplicate=false;
  await prisma.$transaction(async tx=>{
   const task=await fencedTask(tx,input);
   const step=await tx.agentStep.findFirst({where:{id:input.stepId,taskId:input.taskId,status:"ready"},select:{id:true,requiredTools:true}});
   if(!step)throw new Error("DUPLICATE_EXECUTION");
   if(!toolAllowed(step.requiredTools,input.toolName))throw new Error("TOOL_NOT_ALLOWED");
   const taskLocked=await tx.agentTask.updateMany({where:{id:input.taskId,userId:input.ownerUserId,leaseToken:input.fencingToken,leaseOwner:input.workerId,executionRevision:input.executionRevision,leaseExpiresAt:{gt:new Date()},cancelRequestedAt:null,status:{in:["READY","RUNNING"]}},data:{status:"RUNNING"}});
   if(taskLocked.count!==1)throw new Error("STALE_WORKER");
   const claimed=await tx.agentStep.updateMany({where:{id:input.stepId,taskId:input.taskId,status:"ready"},data:{status:"in_progress",startedAt:new Date(),attempt:{increment:1}}});
   if(claimed.count!==1){duplicate=true;throw new Error("DUPLICATE_EXECUTION");}
   started=true;
   await appendEventTx(tx,{...input,type:"tool.started",idempotencyKey:`tool.started:${input.stepId}:${input.executionRevision}`,payload:{toolName:input.toolName},conversationId:task.conversationId});
  },{maxWait:10_000,timeout:15_000}).catch(error=>{
   if(error instanceof Error&&error.message==="DUPLICATE_EXECUTION")return;
   throw error;
  });
  if(duplicate) return {status:"blocked",error:"Duplicate execution is already in progress",sideEffectUncertain:true,cancellationSupported:true};
  if(combined.aborted)throw new Error("CANCELLED_BEFORE_EXECUTION");
  const outcome=await executeRegisteredTool({toolName:input.toolName,args:input.args,context:{...input.context,userId:input.ownerUserId,signal:combined},timeoutMs:input.timeoutMs,signal:combined,approvalVerified});
  await finishStepFenced(input,outcome,startedAt,input.args);return outcome;
 }catch(error){
  if(combined.aborted)return{status:"cancelled",error:"Cancelled; no success committed",sideEffectUncertain:true,cancellationSupported:true};
  if(error instanceof Error&&(error.message==="STALE_WORKER"||error.message==="DUPLICATE_EXECUTION"))return{status:"blocked",error:"Execution lost lease or duplicate start; reconciliation required",sideEffectUncertain:true,cancellationSupported:true};
  if(started){try{await finishStepFenced(input,{status:"blocked",error:error instanceof Error?error.message.slice(0,1000):"Approval or execution blocked",sideEffectUncertain:false,cancellationSupported:false},startedAt,input.args);}catch{/* fencing/reconciliation owns the final state */}}
  return{status:"blocked",error:"Completion persistence failed; reconciliation required",sideEffectUncertain:true,cancellationSupported:true};
 }finally{controllers.delete(key(input));}
}
async function finishStepFenced(e:FencedExecution & {toolName?:string},outcome:ToolExecutionOutcome,startedAt:number,args?:unknown){const stepStatus=outcome.status==="completed"?"completed":outcome.status==="failed"?"failed":"blocked";const eventType=outcome.status==="completed"?"tool.completed":outcome.status==="timeout"?"tool.timeout":outcome.status==="cancelled"?"tool.cancelled":"tool.failed";await prisma.$transaction(async tx=>{
 const task=await fencedTask(tx,e);
 await appendEventTx(tx,{...e,type:eventType,idempotencyKey:`${eventType}:${e.stepId}:${e.executionRevision}`,payload:{status:outcome.status,sideEffectUncertain:outcome.sideEffectUncertain,cancellationSupported:outcome.cancellationSupported},conversationId:task.conversationId});
 await tx.agentToolCall.upsert({where:{taskId_idempotencyKey:{taskId:e.taskId,idempotencyKey:`tool:${e.stepId}:${e.executionRevision}`}},create:{taskId:e.taskId,stepId:e.stepId,toolName:e.toolName??"unknown",status:outcome.status,argsJson:JSON.stringify(sanitizeEventPayload(args??null)).slice(0,16_384),outputJson:JSON.stringify(outcome.output??null).slice(0,16_384),durationMs:Date.now()-startedAt,approvalId:null,sideEffectUncertain:outcome.sideEffectUncertain,errorCode:outcome.error?.slice(0,100)??null,idempotencyKey:`tool:${e.stepId}:${e.executionRevision}`},update:{status:outcome.status,outputJson:JSON.stringify(outcome.output??null).slice(0,16_384),durationMs:Date.now()-startedAt,errorCode:outcome.error?.slice(0,100)??null,sideEffectUncertain:outcome.sideEffectUncertain}});
 const updated=await tx.agentStep.updateMany({where:{id:e.stepId,taskId:e.taskId,status:"in_progress"},data:{status:stepStatus,completedAt:new Date(),outputJson:JSON.stringify(outcome.output??null).slice(0,16_384),errorCode:outcome.error?.slice(0,100)??null}});
 if(updated.count!==1)throw new Error("STALE_WORKER");
 if(stepStatus==="completed"){
  const remaining=await tx.agentStep.count({where:{taskId:e.taskId,status:{notIn:["completed","failed","blocked","cancelled"]}}});
  if(remaining===0){
   await tx.agentTask.updateMany({where:{id:e.taskId,userId:e.ownerUserId,leaseToken:e.fencingToken,leaseOwner:e.workerId,executionRevision:e.executionRevision},data:{status:"COMPLETED",completedAt:new Date(),leaseToken:null,leaseOwner:null,leaseExpiresAt:null}});
  }
 }
},{maxWait:10_000,timeout:15_000});}
/** Atomic cancellation + event; clears lease and increments revision to fence stale completion. */
export async function requestExecutionCancellation(input:FencedExecution&{cancelledByUserId:string}){if(input.cancelledByUserId!==input.ownerUserId)throw new Error("OWNER_REQUIRED");const result=await prisma.$transaction(async tx=>{const task=await tx.agentTask.findFirstOrThrow({where:{id:input.taskId,userId:input.ownerUserId}});if(task.status==="CANCELLED"&&task.cancelRequestedAt)return{cancelled:true,alreadyCancelled:true};if(task.executionRevision!==input.executionRevision||task.leaseToken!==input.fencingToken||task.leaseOwner!==input.workerId||!task.leaseExpiresAt||task.leaseExpiresAt<=new Date()||!["READY","RUNNING"].includes(task.status))throw new Error("STALE_WORKER");await appendEventTx(tx,{...input,type:"task.cancelled",idempotencyKey:`task.cancelled:${input.taskId}:${input.executionRevision}`,payload:{stepId:input.stepId},conversationId:task.conversationId});const updated=await tx.agentTask.updateMany({where:{id:input.taskId,userId:input.ownerUserId,executionRevision:input.executionRevision,leaseToken:input.fencingToken,leaseOwner:input.workerId},data:{cancelRequestedAt:new Date(),status:"CANCELLED",leaseToken:null,leaseOwner:null,leaseExpiresAt:null,executionRevision:{increment:1}}});if(updated.count!==1)throw new Error("STALE_WORKER");await tx.agentStep.updateMany({where:{id:input.stepId,taskId:input.taskId,status:{in:["pending","ready","in_progress","awaiting_approval"]}},data:{status:"cancelled",completedAt:new Date()}});return{cancelled:true};},{maxWait:10_000,timeout:15_000});controllers.get(key(input))?.abort();controllers.delete(key(input));return result;}
