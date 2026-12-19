type LogoProps = {
  showTitle?: boolean;
  alignment?: 'bottom' | 'right';
};

export function Logo({ showTitle = false, alignment = 'bottom' }: LogoProps) {
  return (
    <div className={`logo logo-${alignment}`}>
      <img src="/icon.png" alt="Nixson logo" />
      {showTitle && (
        <div className="logo-title" aria-label="Nixson">
          <span>Nix</span>
          <span className="logo-title-accent">son</span>
        </div>
      )}
    </div>
  );
}
