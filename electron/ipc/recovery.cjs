const { app, ipcMain, safeStorage } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

function createRecovery(root, storage = safeStorage) {
  const file = (id) => {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error('Invalid recovery ID');
    return path.join(root, `${id}.recovery`);
  };
  return {
    async write(id, snapshot) {
      if (!storage.isEncryptionAvailable()) throw new Error('Windows encryption is unavailable for recovery copies.');
      const target = file(id);
      await fs.mkdir(root, { recursive: true });
      const data = storage.encryptString(JSON.stringify({ ...snapshot, bytes: Buffer.from(snapshot.bytes).toString('base64'), savedAt: Date.now() }));
      const tmp = `${target}.${crypto.randomUUID()}.tmp`;
      try { await fs.writeFile(tmp, data); await fs.rename(tmp, target); }
      finally { await fs.rm(tmp, { force: true }).catch(() => {}); }
    },
    async read(id) {
      const snapshot = JSON.parse(storage.decryptString(await fs.readFile(file(id))));
      return { ...snapshot, bytes: Buffer.from(snapshot.bytes, 'base64') };
    },
    async remove(id) { await fs.rm(file(id), { force: true }); },
    async list() {
      await fs.mkdir(root, { recursive: true });
      const result = [];
      for (const name of await fs.readdir(root)) {
        if (!name.endsWith('.recovery')) continue;
        const id = name.slice(0, -9);
        try {
          const snapshot = await this.read(id);
          result.push({ id, name: snapshot.name, savedAt: snapshot.savedAt });
        } catch { result.push({ id, name: 'Unreadable recovery copy', unreadable: true }); }
      }
      return result.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    },
  };
}

function register() {
  const recovery = createRecovery(path.join(app.getPath('userData'), 'recovery'));
  for (const method of ['list', 'read', 'write', 'remove']) {
    ipcMain.handle(`recovery:${method}`, (_event, ...args) => recovery[method](...args));
  }
}
module.exports = { register, createRecovery };
