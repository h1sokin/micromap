// Presentation-only filtering. The graph, versions and dependency analysis remain intact.
export function effectiveEdgeMode(graph, preference='auto'){
  if(preference==='selected'||preference==='all')return preference;
  return graph.nodes.length>25?'selected':'all';
}
export function visibleEdges(graph,selected,analysis,preference='auto'){
  if(effectiveEdgeMode(graph,preference)==='all')return graph.edges;
  const affected=new Set(analysis?.affected?.map(x=>x.id)||[]);
  if(analysis?.root)affected.add(analysis.root);
  return graph.edges.filter(e=>
    (selected&&(e.source===selected||e.target===selected))||
    (analysis&&affected.has(e.source)&&affected.has(e.target))
  );
}
