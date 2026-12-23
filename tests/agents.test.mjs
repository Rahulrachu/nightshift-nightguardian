import test from 'node:test'; import assert from 'node:assert';
import {scanText,CREW} from '../src/agents.mjs';
test('crew of 4',()=>assert.equal(CREW.length,4));
test('clean text',()=>assert.equal(scanText('const x=1').length,0));
test('detects eval redacted',()=>{const f=scanText('eval(x)');assert.equal(f[0].kind,'eval');assert.equal(f[0].redacted,true);});
