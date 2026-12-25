import { createServer } from 'node:http';
import { Duplex } from 'node:stream';
import { once } from 'node:events';

// Exercise Node's HTTP parser and the full Express stack without binding a port.
export function inProcess(app, token) {
  return async (path, options = {}) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); },
    });
    const body = options.body ?? '';
    const headers = new Headers(options.headers);
    if (token) headers.set('authorization','Bearer ' + token);
    headers.set('host','localhost');
    headers.set('connection','close');
    headers.set('content-length',String(Buffer.byteLength(body)));
    const fields = [...headers].map(([k,v]) => k + ': ' + v);
    const response = once(socket,'finish');
    createServer(app).emit('connection',socket);
    socket.push([`${options.method ?? 'GET'} ${path} HTTP/1.1`,...fields,'',body].join('\r\n'));
    await response;
    socket.destroy();
    const raw = Buffer.concat(chunks);
    const end = raw.indexOf('\r\n\r\n');
    const [status,...lines] = raw.subarray(0,end).toString().split('\r\n');
    const result = new Headers();
    for (const line of lines) {
      const colon = line.indexOf(':');
      result.append(line.slice(0,colon),line.slice(colon+1).trim());
    }
    const bytes = raw.subarray(end+4);
    return new Response(bytes.length ? bytes : null,{status:Number(status.split(' ')[1]),headers:result});
  };
}
export const post = (fetch, path, body) => fetch(path, {
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
});
