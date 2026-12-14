import type {IdentityStore} from '../community/identity.ts';

export class Store implements IdentityStore {
  rows = new Map<string, {value:string; expires:number|null}>();
  now = Date.now();
  read(k: string) {
    const row = this.rows.get(k);
    if (row?.expires && row.expires <= this.now) return null;
    return row?.value ?? null;
  }
  async get(k: string) { return this.read(k); }
  async put(k: string, value: string, expires: number|null) { this.rows.set(k,{value,expires}); }
  async take(k: string) { const value = this.read(k); this.rows.delete(k); return value; }
  async delete(k: string) { this.rows.delete(k); }
  async create(k: string, value: string, expires: number|null) {
    if (this.read(k) !== null) return false;
    this.rows.set(k,{value,expires}); return true;
  }
  async compareAndSet(k: string, expected: string, value: string) {
    if (this.read(k) !== expected) return false;
    this.rows.get(k)!.value = value; return true;
  }
}
