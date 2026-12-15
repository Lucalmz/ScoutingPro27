/**
 * Layer 1 Architectural Section Divider:
 * 40px 45-degree diagonal hatch band with 12x12px + crosshair markers at the 4 rail corner intersections.
 */
export function SectionDivider() {
  return (
    <div className="relative w-full section-hatch-divider" aria-hidden="true">
      <span className="crosshair-marker absolute top-0 left-0 -translate-x-1/2 -translate-y-1/2 z-40" />
      <span className="crosshair-marker absolute bottom-0 left-0 -translate-x-1/2 translate-y-1/2 z-40" />
      <span className="crosshair-marker absolute top-0 right-0 translate-x-1/2 -translate-y-1/2 z-40" />
      <span className="crosshair-marker absolute bottom-0 right-0 translate-x-1/2 translate-y-1/2 z-40" />
    </div>
  );
}
