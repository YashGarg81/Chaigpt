import { describe, expect, test } from "bun:test";
import { blockedSteps, readySteps, topologicalOrder, validatePlan, type PlanStep } from "../features/agents/autonomous/planner";
import { canTransitionStep, canTransitionTask, normalizeLegacyTaskState, transitionTask } from "../features/agents/autonomous/state-machine";
const step = (id:string, dependsOn:string[]=[], order=0): PlanStep => ({id,order,title:id,description:"do "+id,dependsOn,expectedOutput:"output",requiredTools:[],approvalClass:"read-only",approvalRequired:false,successCriteria:["output validated"],maxAttempts:1});
const plan = (steps:unknown[]) => ({version:1,goal:"test",constraints:[],steps,limits:{maxSteps:50,maxDurationMs:1000,maxReplans:1,perStepTimeoutMs:100,perToolTimeoutMs:50,maxRetries:1}});
describe("B1 structured planner and DAG",()=>{
 test("valid linear plan",()=>{const r=validatePlan(plan([step("a"),step("b",["a"],1)]));expect(r.valid).toBe(true);if(r.valid)expect(r.topologicalOrder).toEqual(["a","b"]);});
 test("valid branching DAG and stable ordering",()=>{const r=validatePlan(plan([step("z",["a"],3),step("b",["a"],1),step("a",[],0),step("c",["a"],2)]));expect(r.valid).toBe(true);if(r.valid)expect(r.topologicalOrder).toEqual(["a","b","c","z"]);});
 test("missing dependency",()=>expect(validatePlan(plan([step("a",["missing"])])).valid).toBe(false));
 test("duplicate dependency",()=>expect(validatePlan(plan([step("a"),step("b",["a","a"],1)])).valid).toBe(false));
 test("self dependency",()=>expect(validatePlan(plan([step("a",["a"])])).valid).toBe(false));
 test("cycle and unreachable states",()=>{const steps=[step("a",["b"]),step("b",["a"],1)];expect(topologicalOrder(steps)).toBeNull();expect(validatePlan(plan(steps)).valid).toBe(false);});
 test("ready resolution",()=>{const steps=[step("a"),step("b",["a"],1),step("c",["a"],2)];expect(readySteps(steps)).toEqual(["a"]);expect(readySteps(steps,["a"])).toEqual(["b","c"]);});
 test("failed dependency propagation",()=>{const steps=[step("a"),step("b",["a"],1),step("c",["b"],2),step("d",[],3)];expect(readySteps(steps,[],["a"])).toEqual(["d"]);expect([...blockedSteps(steps,["a"])]).toEqual(expect.arrayContaining(["b","c"]));});
 test("maximum steps and malformed output",()=>{const limits=plan([step("a")]);limits.limits.maxSteps=0;expect(validatePlan(limits).valid).toBe(false);expect(validatePlan(null).valid).toBe(false);expect(validatePlan({...plan([step("a")]),steps:"bad"}).valid).toBe(false);expect(validatePlan(plan([{...step("a"),successCriteria:[]}])).valid).toBe(false);});
 test("unregistered tool rejection",()=>expect(validatePlan(plan([{...step("a"),requiredTools:["not_registered"]}]),["web_search"]).valid).toBe(false));
 test("sensitive approval cannot be disabled",()=>expect(validatePlan(plan([{...step("a"),approvalClass:"sensitive",approvalRequired:false}])).valid).toBe(false));
});
describe("B1 durable state machine",()=>{
 test("valid task transitions",()=>{expect(transitionTask("CREATED","PLANNING")).toBe("PLANNING");expect(canTransitionTask("PLANNING","READY")).toBe(true);expect(canTransitionTask("RUNNING","COMPLETED")).toBe(true);});
 test("invalid and terminal transitions",()=>{expect(canTransitionTask("CREATED","RUNNING")).toBe(false);expect(canTransitionTask("COMPLETED","READY")).toBe(false);expect(canTransitionTask("CANCELLED","READY",true)).toBe(false);expect(()=>transitionTask("COMPLETED","RUNNING")).toThrow();});
 test("failed retry requires explicit safe retry",()=>{expect(canTransitionTask("FAILED","READY")).toBe(false);expect(canTransitionTask("FAILED","READY",true)).toBe(true);});
 test("step transitions and terminal protection",()=>{expect(canTransitionStep("pending","ready")).toBe(true);expect(canTransitionStep("in_progress","completed")).toBe(true);expect(canTransitionStep("completed","ready")).toBe(false);expect(canTransitionStep("failed","ready",true)).toBe(true);});
 test("legacy Workstream 9 values preserved",()=>{expect(normalizeLegacyTaskState("pending")).toBe("CREATED");expect(normalizeLegacyTaskState("in_progress")).toBe("RUNNING");expect(normalizeLegacyTaskState("unknown")).toBe("BLOCKED");});
});
