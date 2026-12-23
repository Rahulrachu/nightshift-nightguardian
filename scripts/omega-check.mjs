// Run after `npm install`: validates the NightGuardian workflow graph with
// the real @future-agi/omega-core SDK and prints the validated definition.
import {buildOmegaWorkflow} from '../src/omega-adapter.mjs';
const wf=await buildOmegaWorkflow();
console.log(JSON.stringify({omega:'@future-agi/omega-core',validated_at:new Date().toISOString(),workflow:wf.workflow},null,2));
