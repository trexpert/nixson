import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

async function download(api, document) {
  const source = await readFile(new URL('../src/api.ts', import.meta.url), 'utf8');
  const implementation = source
    .slice(source.indexOf('export async function downloadInstaller()'))
    .replace('export ', '')
    .replace('api<{ token: string }>', 'api');
  return vm.runInNewContext(`${implementation}\ndownloadInstaller()`, {
    api,
    document,
    backendUrl: 'https://backend.example',
  });
}

test('installer download obtains a grant and hands the URL to the browser', async () => {
  const events = [];
  const link = {
    click() {
      events.push('click');
    },
    remove() {
      events.push('remove');
    },
  };
  await download(
    async (path, init) => {
      assert.equal(path, '/repository/installer.iso');
      assert.equal(init.method, 'POST');
      return { token: 'download grant' };
    },
    {
      createElement(tag) {
        assert.equal(tag, 'a');
        return link;
      },
      body: {
        appendChild(element) {
          assert.equal(element, link);
          events.push('append');
        },
      },
    }
  );
  assert.equal(link.href, 'https://backend.example/api/repository/installer.iso?download=download%20grant');
  assert.equal(link.download, undefined);
  assert.deepEqual(events, ['append', 'click', 'remove']);
});

test('installer download propagates grant errors before starting a transfer', async () => {
  await assert.rejects(
    download(async () => {
      throw new Error('Build an installer ISO first');
    }, {}),
    /Build an installer ISO first/
  );
});
