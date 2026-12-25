import test from 'node:test';
import assert from 'node:assert/strict';
import {effectiveEdgeMode,visibleEdges} from '../src/visibility.js';
const edges=[{source:'api',target:'db'},{source:'gateway',target:'api'},{source:'other',target:'queue'}];
const graph={nodes:Array.from({length:100},(_,i)=>({id:String(i)})),edges};
test('large map starts without links; small map shows all',()=>{
  assert.equal(effectiveEdgeMode(graph), 'selected');
  assert.deepEqual(visibleEdges(graph,null,null),[]);
  assert.equal(effectiveEdgeMode({...graph,nodes:graph.nodes.slice(0,6)}),'all');
});
test('click shows incoming and outgoing edges only',()=>{
  assert.deepEqual(visibleEdges(graph,'api',null),edges.slice(0,2));
  assert.deepEqual(visibleEdges(graph,'api',null,'all'),edges);
  assert.equal(graph.edges.length,3);
});
test('simulation keeps the potential impact path visible',()=>{
  assert.deepEqual(visibleEdges(graph,'db',{root:'db',affected:[{id:'api'},{id:'gateway'}]},'selected'),edges.slice(0,2));
});
