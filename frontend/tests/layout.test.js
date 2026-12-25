import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutPositions} from '../src/layout.js';

test('grid has one unique position for each of 100 services',()=>{
 const graph={nodes:Array.from({length:100},(_,i)=>({id:'n'+i,x:4,y:4,z:4})),edges:[]};
 const p=layoutPositions(graph,'grid');
 assert.equal(Object.keys(p).length,100);
 assert.equal(new Set(Object.values(p).map(v=>v.x+':'+v.y)).size,100);
 assert.ok(Object.values(p).every(v=>v.z===0));
 assert.equal(graph.nodes[0].x,4);
});
test('dependency layout places caller above its dependency and preserves links',()=>{
 const graph={nodes:[{id:'api'},{id:'db'},{id:'gateway'}],edges:[{source:'api',target:'db'},{source:'gateway',target:'api'}]};
 const p=layoutPositions(graph);
 assert.ok(p.gateway.y<p.api.y&&p.api.y<p.db.y);
 assert.deepEqual(layoutPositions(graph),p);
 assert.equal(graph.edges.length,2);
});
test('cycles are finite and do not overlap',()=>{
 const graph={nodes:[{id:'a'},{id:'b'}],edges:[{source:'a',target:'b'},{source:'b',target:'a'}]};
 const p=layoutPositions(graph);
 assert.ok(Object.values(p).every(v=>Object.values(v).every(Number.isFinite)));
 assert.notEqual(p.a.x,p.b.x);
});
