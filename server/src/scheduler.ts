// Do not let a long TMS Retry-After suppress local deadlines or discovery.
// One invocation per job per process. Database locks guard multiple processes.
type Job = () => Promise<unknown>;
export function schedule(jobs:Record<string,Job>, report:(job:string)=>void, interval=30000) {
  const running = new Map<string,Promise<void>>();
  let stopped = false;
  function run() {
    if (stopped) return;
    for (const [name,job] of Object.entries(jobs)) {
      if (running.has(name)) continue;
      const work = Promise.resolve().then(job).then(()=>{},()=>report(name))
        .finally(()=>{ running.delete(name); });
      running.set(name,work);
    }
  }
  const timer = setInterval(run,interval);
  return {
    run,
    async stop() {
      stopped=true;
      clearInterval(timer);
      await Promise.allSettled([...running.values()]);
    },
  };
}
