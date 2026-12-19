import type { Deployment } from './deployment-view';

type Props = {
  deployment: Deployment;
  revision: string | null;
};

export function DeploymentVersion({ deployment, revision }: Props) {
  const known = deployment.deployedSystem;
  const state =
    !revision || !known?.nixpkgsRevision ? 'unknown' : known.nixpkgsRevision === revision ? 'current' : 'outdated';
  const label = { unknown: 'Version unknown', current: 'Up to date', outdated: 'Outdated' }[state];
  const observed = known?.checkedAt ? `Checked ${known.checkedAt}` : `Deployed ${known?.deployedAt ?? 'never'}`;

  return (
    <span
      className={`deployment-version ${state}`}
      role="img"
      aria-label={label}
      title={`${label} · Last known revision: ${known?.nixpkgsRevision ?? 'unknown'} · ${observed}. Check selected versions to refresh running machines.`}
    />
  );
}
