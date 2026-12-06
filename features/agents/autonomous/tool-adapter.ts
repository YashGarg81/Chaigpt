import Ajv from "ajv"; import { asSchema } from "ai"; import { filterAllowedTools } from "@/features/workstream8/assistant-validation"; import { getRegisteredChatTools, type ToolExecutionContext } from "@/features/tools/utils/tool-registry"; import { sanitizeEventPayload } from "./events";
export const SENSITIVE_REGISTERED_TOOLS=new Set(["manage_geofence"]); export const MAX_TOOL_OUTPUT_BYTES=16_384; const ajv=new Ajv({allErrors:true});
export type ToolExecutionOutcome={status:"completed"|"failed"|"cancelled"|"timeout"|"blocked";output?:unknown;error?:string;sideEffectUncertain:boolean;cancellationSupported:boolean};
interface AiTool {inputSchema?:unknown;execute?:(input:unknown,options:{abortSignal?:AbortSignal;toolCallId:string;messages:unknown[]})=>Promise<unknown>|unknown}
type RegisteredToolProvider = (context: ToolExecutionContext) => Record<string, unknown>;
let testRegisteredToolProvider: RegisteredToolProvider | undefined;
export function __setRegisteredToolProviderForTests(provider?: RegisteredToolProvider) {
 if (process.env.NODE_ENV !== "test") throw new Error("TEST_TOOL_PROVIDER_DISABLED");
 testRegisteredToolProvider = provider;
 return () => { testRegisteredToolProvider = undefined; };
}
function registeredTools(context: ToolExecutionContext): Record<string, unknown> { return testRegisteredToolProvider ? testRegisteredToolProvider(context) : getRegisteredChatTools(context); }
function abortError(signal:AbortSignal){return signal.reason instanceof Error?signal.reason:new Error("Cancelled");}
async function validateInput(tool:AiTool,input:unknown):Promise<string|null>{if(!tool.inputSchema)return null;const schema=asSchema(tool.inputSchema as never);if(schema.validate){const result=await schema.validate(input);if(!result.success)return result.error?.message??"Invalid tool input";}const json=await schema.jsonSchema;if(json&&typeof json==="object"){const validate=ajv.compile(json as object);if(!validate(input))return validate.errors?.map(e=>`${e.dataPath||"input"} ${e.message??"invalid"}`).join(";").slice(0,1000)??"Invalid tool input";}return null;}
export async function validateRegisteredToolInput(input:{toolName:string;args:unknown;context:ToolExecutionContext;allowedTools?:readonly string[]}):Promise<string|null>{const registered=registeredTools(input.context);const tools=filterAllowedTools(registered,input.allowedTools?[...input.allowedTools]:[input.toolName]) as Record<string,AiTool>;const tool=tools[input.toolName];if(!tool)return "Tool unregistered, disabled or not allowed";return validateInput(tool,input.args);}
function safeOutput(value:unknown){const safe=sanitizeEventPayload(value);const json=JSON.stringify(safe);return Buffer.byteLength(json)>MAX_TOOL_OUTPUT_BYTES?{truncated:true,preview:json.slice(0,1000)}:safe;}
/** C1 adapter: exclusively resolves getRegisteredChatTools, validates schema, blocks sensitive actions, propagates AbortSignal. */
export async function executeRegisteredTool(input:{toolName:string;args:unknown;context:ToolExecutionContext;allowedTools?:readonly string[];timeoutMs?:number;signal?:AbortSignal;approvalVerified?:boolean;sensitiveApproval?:never}):Promise<ToolExecutionOutcome>{
 const toolName=input.toolName;if(!toolName||SENSITIVE_REGISTERED_TOOLS.has(toolName)&&input.approvalVerified!==true)return{status:"blocked",error:SENSITIVE_REGISTERED_TOOLS.has(toolName)?"Exact approval workflow unavailable; sensitive tool blocked":"Unregistered tool",sideEffectUncertain:false,cancellationSupported:false};
 if(input.signal?.aborted)return{status:"cancelled",error:"Cancelled before execution",sideEffectUncertain:false,cancellationSupported:true};
  const controller=new AbortController();const signal=AbortSignal.any([...(input.signal?[input.signal]:[]),controller.signal]);const combined=new AbortController();const relay=()=>combined.abort(abortError(signal));signal.addEventListener("abort",relay,{once:true});if(signal.aborted)relay();
  const registered=registeredTools({...input.context,signal:combined.signal});const tools=filterAllowedTools(registered,input.allowedTools?[...input.allowedTools]:[toolName]) as Record<string,AiTool>;const tool=tools[toolName];if(!tool||typeof tool.execute!=="function")return{status:"blocked",error:"Tool unregistered, disabled or not allowed",sideEffectUncertain:false,cancellationSupported:false};
 const invalid=await validateInput(tool,input.args).catch(error=>(error as Error).message);if(invalid)return{status:"blocked",error:`Invalid tool input: ${invalid}`.slice(0,1500),sideEffectUncertain:false,cancellationSupported:false};
 if(input.signal?.aborted)return{status:"cancelled",error:"Cancelled before execution",sideEffectUncertain:false,cancellationSupported:true};
  const timeout=Math.max(1,Math.min(input.timeoutMs??30_000,600_000));
 let timedOut=false;const timer=setTimeout(()=>{timedOut=true;controller.abort(new Error("Tool timeout"));combined.abort(new Error("Tool timeout"));},timeout);
 const execution=Promise.resolve().then(()=>tool.execute!(input.args,{abortSignal:combined.signal,toolCallId:`agent-${crypto.randomUUID()}`,messages:[]}));const guarded=execution.then(value=>({ok:true as const,value}),error=>({ok:false as const,error}));
 try{
  let result: Awaited<typeof guarded>;
  if (combined.signal.aborted) {
   result = await Promise.race([guarded, new Promise<Awaited<typeof guarded>>(resolve => setTimeout(() => resolve({ ok: false, error: abortError(combined.signal) }), Math.min(timeout, 5_000)))]);
  } else {
   result = await new Promise<Awaited<typeof guarded>>(resolve => {
    const onAbort = () => {
     combined.signal.removeEventListener("abort", onAbort);
     void Promise.race([guarded, new Promise<Awaited<typeof guarded>>(fallback => setTimeout(() => fallback({ ok: false, error: abortError(combined.signal) }), Math.min(timeout, 5_000)))]).then(resolve);
    };
    combined.signal.addEventListener("abort", onAbort, { once: true });
    guarded.then(value => { combined.signal.removeEventListener("abort", onAbort); resolve(value); });
   });
  }
  if(combined.signal.aborted||result.ok===false&&combined.signal.aborted){return{status:timedOut?"timeout":input.signal?.aborted?"cancelled":"cancelled",error:timedOut?"Tool timeout":"Cancelled",sideEffectUncertain:true,cancellationSupported:true};}
  if(!result.ok)return{status:"failed",error:result.error instanceof Error?result.error.message.slice(0,1000):"Tool failed",sideEffectUncertain:false,cancellationSupported:true};
  if(result.value&&typeof result.value==="object"&&"error" in result.value&&(result.value as {error?:unknown}).error)return{status:"failed",error:String((result.value as {error:unknown}).error).slice(0,1000),sideEffectUncertain:false,cancellationSupported:true};
  return{status:"completed",output:safeOutput(result.value),sideEffectUncertain:false,cancellationSupported:true};
 }finally{clearTimeout(timer);signal.removeEventListener("abort",relay);execution.catch(()=>{});}
}
