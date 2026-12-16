// tsyringe (under @peculiar/x509) vägrar starta utan Reflect.getMetadata, och reflect-metadata är inte installerat.
// x509 skriver inga typmetadata, så en enkel karta per objekt räcker för det tsyringe läser och skriver.
const store = new WeakMap();
const own = (k, t) => store.get(t)?.get(k);
Reflect.getOwnMetadata ??= own;
Reflect.getMetadata ??= (k, t) => {
  for (let o = t; o; o = Object.getPrototypeOf(o)) if (own(k, o) !== undefined) return own(k, o);
};
Reflect.defineMetadata ??= (k, v, t) => {
  if (!store.has(t)) store.set(t, new Map());
  store.get(t).set(k, v);
};
