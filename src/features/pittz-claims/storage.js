// Keep Devnet SDK login and logout separate from the site's Mainnet session.
export function isolatedStorage(storage) {
  const prefix = 'pittz-claims-devnet:sdk:';
  const keys = () => Array.from({length: storage.length}, (_, i) => storage.key(i)).filter(key => key?.startsWith(prefix));
  return {
    getItem: key => storage.getItem(prefix + key),
    setItem: (key, value) => storage.setItem(prefix + key, value),
    removeItem: key => storage.removeItem(prefix + key),
    clear: () => keys().forEach(key => storage.removeItem(key)),
    key: index => keys()[index]?.slice(prefix.length) ?? null,
    get length() { return keys().length; },
  };
}
