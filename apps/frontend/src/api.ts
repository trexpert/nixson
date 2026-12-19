import { getAccessToken } from './auth';

export const backendUrl = (import.meta.env.VITE_BACKEND_URL || '').replace(/\/+$/, '');

export type RepositoryStatus = {
  enabled: boolean;
  automaticFlakeUpdates: boolean;
  operation:
    'idle' | 'initializing' | 'updating' | 'applying' | 'resetting' | 'deploying' | 'upgrading' | 'building-iso';
  state:
    | 'disabled'
    | 'clean'
    | 'dirty'
    | 'ahead'
    | 'behind'
    | 'diverged'
    | 'conflicted'
    | 'error'
    | 'initializing'
    | 'waiting-for-host-key'
    | 'failed';
  branch: string | null;
  localCommit: string | null;
  remoteCommit: string | null;
  inventoryChanges: boolean;
  deploymentOnlyChanges: boolean;
  lastSuccessfulUpdate: string | null;
  error: string | null;
  pushedCommit?: string;
};

export type ModuleInfo = {
  id: string;
  configured: boolean;
  options: Record<string, ModuleOption>;
  source: string;
};

export type ModuleOption = {
  type: string;
  widget: 'checkbox' | 'firewall-ports' | 'number' | 'number-random' | 'select' | 'string-list' | 'text' | 'user-list';
  label?: string;
  default?: unknown;
  defaultFrom?: string;
  itemType?: string | { type: string; fields: Record<string, ModuleOption> };
  values?: string[];
  min?: number;
  max?: number;
  nullable?: boolean;
  required?: boolean;
};

export type HostKeyRequest = {
  id: string;
  kind: 'unknown' | 'changed';
  host: string;
  port: number;
  keyType: string;
  oldFingerprints: string[];
  newFingerprint: string;
  operation: {
    kind: 'repository' | 'deployment';
    action: string;
    id: string | null;
  };
  createdAt: string;
  expiresAt: string;
};

export type RepositoryOperationResponse =
  | RepositoryStatus
  | {
      hostKeyApprovalRequired: true;
      request: HostKeyRequest;
    };

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getAccessToken();
  const res = await fetch(`${backendUrl}/api${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error || res.statusText);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export function apiEventSource(path: string) {
  const events = new EventTarget() as EventTarget & { close: () => void };
  const controller = new AbortController();
  events.close = () => controller.abort();

  void (async () => {
    try {
      const token = await getAccessToken();
      const response = await fetch(`${backendUrl}/api${path}`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error(response.statusText);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffered = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffered += value.replace(/\r\n/g, '\n');
        let boundary;
        while ((boundary = buffered.indexOf('\n\n')) !== -1) {
          const message = buffered.slice(0, boundary);
          buffered = buffered.slice(boundary + 2);
          let name = 'message';
          const data: string[] = [];
          for (const line of message.split('\n')) {
            if (line.startsWith('event:')) name = line.slice(6).trimStart();
            if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
          }
          events.dispatchEvent(new MessageEvent(name, { data: data.join('\n') }));
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) events.dispatchEvent(new Event('error'));
    }
  })();

  return events;
}

export async function downloadInstaller() {
  const { token } = await api<{ token: string }>('/repository/installer.iso', {
    method: 'POST',
  });
  // Let the browser stream the ISO to disk instead of buffering it in a Blob.
  const link = document.createElement('a');
  link.href = `${backendUrl}/api/repository/installer.iso?download=${encodeURIComponent(token)}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
