// Deterministic visual positions; no changes to services or dependency edges.
export function layoutPositions(graph,mode='dependencies'){
  const nodes=[...graph.nodes].sort((a,b)=>a.id.localeCompare(b.id,'en'));
  const result={};
  if(!nodes.length)return result;
  if(mode==='grid'){
    const cols=Math.ceil(Math.sqrt(nodes.length*1.35)),rows=Math.ceil(nodes.length/cols);
    for(let i=0;i<nodes.length;i++){
      const row=Math.floor(i/cols),column=i%cols,count=Math.min(cols,nodes.length-row*cols);
      result[nodes[i].id]={x:(column-(count-1)/2)*240,y:(row-(rows-1)/2)*160,z:0};
    }
    return result;
  }
  const outgoing=new Map(nodes.map(n=>[n.id,[]]));
  for(const e of graph.edges)if(outgoing.has(e.source)&&outgoing.has(e.target))outgoing.get(e.source).push(e.target);
  let depth=new Map(nodes.map(n=>[n.id,0]));
  // Limit levels to keep long chains and cycles finite and manageable.
  for(let i=0;i<5;i++){
    const next=new Map(depth);
    for(const n of nodes){const deps=outgoing.get(n.id);if(deps.length)next.set(n.id,Math.min(5,Math.max(...deps.map(id=>depth.get(id)))+1))}
    depth=next;
  }
  const layers=new Map();
  for(const n of nodes){const d=depth.get(n.id);if(!layers.has(d))layers.set(d,[]);layers.get(d).push(n)}
  const keys=[...layers.keys()],mid=(Math.max(...keys)+Math.min(...keys))/2;
  for(const [d,group] of layers)group.forEach((n,i)=>{
    result[n.id]={x:(i-(group.length-1)/2)*240,y:(mid-d)*160,z:(i%2-.5)*80+(d%3-1)*60};
  });
  return result;
}
