// Presentation adapter only: raw compiler SVG remains the equivalence surface.
// A deliberately small light preview, not the Viewer's complete theme/export path.
export function previewSvg(svg) {
  const css = `svg{font-family:Arial,sans-serif;background:#fff;color:#1e293b}
    text{fill:#1e293b} .t-muted{fill:#64748b} .t-primary{fill:#0f172a}
    rect{fill:#f8fafc;stroke:#94a3b8} path{fill:none;stroke:#64748b}
    .c-grid{stroke:#e2e8f0} .m-default,.m-emphasis,.m-security,.m-dashed{fill:#64748b}
    .s-default{stroke:#64748b} .s-emphasis{stroke:#2563eb} .s-security{stroke:#dc2626}
    .f-bg{fill:#fff} .f-surface{fill:#f8fafc} .f-accent{fill:#dbeafe}
    .edge-label-mask{fill:#fff} .workflow-lane{fill:#f1f5f9}
    .semantic-sigil{fill:#64748b} .semantic-sigil path{stroke:none;fill:currentColor}`;
  return svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
    .replace(/(<svg\b[^>]*>)/, `$1<style>${css}</style>`);
}
