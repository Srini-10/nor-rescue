import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { validateAddress } from '../ndr/validation.ts';
import type { Address } from '../ndr/validation.ts';

// The synthetic launcher uses a fresh key per disposable database. A durable
// deployment must inject the same secret on every worker across restarts.
export class AddressVault {
  #key: Buffer;
  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error('Expected a 32-byte address key');
    this.#key = Buffer.from(key);
  }

  sealDraft(address: Omit<Address,'pincode'>,tenant:string,awb:string,decision:string) {
    return this.encrypt(address,tenant,awb,'draft:'+decision);
  }
  completeDraft(payload:unknown,pincode:string,tenant:string,awb:string,decision:string) {
    return this.decrypt(payload,tenant,awb,'draft:'+decision,pincode);
  }
  seal(address: Address, tenant:string,awb:string,decision:string) {
    return this.encrypt(address,tenant,awb,decision);
  }
  private encrypt(address: Omit<Address,'pincode'>, tenant: string, awb: string, decision: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm',this.#key,nonce);
    cipher.setAAD(Buffer.from(JSON.stringify([tenant,awb,decision,'address-v1'])));
    const body = Buffer.concat([cipher.update(JSON.stringify(address),'utf8'),cipher.final()]);
    return { encrypted:Buffer.concat([nonce,cipher.getAuthTag(),body]).toString('base64') };
  }

  open(payload: unknown, tenant: string, awb: string, decision: string): Address {
    return this.decrypt(payload,tenant,awb,decision);
  }
  private decrypt(payload: unknown,tenant:string,awb:string,decision:string,pincode?:string): Address {
    try {
      const bytes = Buffer.from((payload as {encrypted:string}).encrypted,'base64');
      const decipher = createDecipheriv('aes-256-gcm',this.#key,bytes.subarray(0,12));
      decipher.setAAD(Buffer.from(JSON.stringify([tenant,awb,decision,'address-v1'])));
      decipher.setAuthTag(bytes.subarray(12,28));
      const json = Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]);
      const data=JSON.parse(json.toString('utf8'));
      const checked = validateAddress(pincode ? {...data,pincode} : data);
      if (checked.ok) return checked.value;
    } catch { /* Never propagate a payload or a parser error. */ }
    throw new Error('Address unavailable');
  }
}
