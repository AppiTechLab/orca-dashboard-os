import { assert, test } from 'orca/testing'
import { remoteKey } from '../lib/repos.mjs'

test('remote keys match HTTPS links and SSH remotes of the same GitLab project', () => {
  const key = 'gitlab.com/appitech/internal/heds/careconverse'
  for (const url of [
    'https://gitlab.com/appitech/internal/heds/careconverse',
    'https://gitlab.com/Appitech/internal/heds/careconverse.git',
    'https://oauth2@gitlab.com/appitech/internal/heds/careconverse/',
    'git@gitlab.com:appitech/internal/heds/careconverse.git',
    'ssh://git@gitlab.com:22/appitech/internal/heds/careconverse.git'
  ]) assert.equal(remoteKey(url), key, url)
  for (const bad of ['', 'D:/Projects/careconverse', 'file:///tmp/x.git', 'https://gitlab.com/', 42 as any]) {
    assert.equal(remoteKey(bad), null, String(bad))
  }
})
