// A structural change names its target as the diagram shows it: a node by its label, an edge by its ends and label.
// A name another node or edge also carries, such as a repeated message, keeps the target's ID beside it.
export function changeTargetName(semantic, target) {
  const nodes = semantic?.nodes || [], label = id => nodes.find(node => node.id === id)?.label || id;
  const names = [...nodes.map(node => [node.id, label(node.id)]),
    ...(semantic?.edges || []).map(edge => [edge.id, `${label(edge.from)} → ${label(edge.to)}${edge.label ? ` · ${edge.label}` : ''}`])];
  const name = names.find(([id]) => id === target)?.[1] ?? target;
  return { name, ambiguous: names.filter(([, other]) => other === name).length > 1 };
}

// A mark can be on the shape itself or on its parent group. Override native
// strokes in both themes, leaving the mask beneath the edge untouched.
export function changePreviewCss(scope) {
  return `
${scope} [data-explainer-change="added"]{--explainer-change:var(--good)}
${scope} [data-explainer-change="modified"]{--explainer-change:var(--caution)}
${scope} [data-explainer-change="removed"]{--explainer-change:var(--bad);opacity:.62}
${scope} :is([data-explainer-change]:is(rect,path,circle,ellipse,polygon,polyline,line),[data-explainer-change]>:is(rect,path,circle,ellipse,polygon,polyline,line):not(.c-mask)){stroke:var(--explainer-change)!important;stroke-width:2.5px!important}
${scope} :is([data-explainer-change="removed"]:is(rect,path,circle,ellipse,polygon,polyline,line),[data-explainer-change="removed"]>:is(rect,path,circle,ellipse,polygon,polyline,line):not(.c-mask)){stroke-dasharray:6 4!important}`;
}
