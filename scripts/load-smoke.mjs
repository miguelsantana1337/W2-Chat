const base=process.env.LOAD_TEST_BASE_URL;
if(!base||process.env.LOAD_TEST_CONFIRM!=="synthetic-staging"){
  throw new Error("Defina LOAD_TEST_BASE_URL e LOAD_TEST_CONFIRM=synthetic-staging. O script não escolhe alvo nem executa em produção por padrão.");
}
const origin=new URL(base);if(origin.protocol!=="https:"&&!['localhost','127.0.0.1'].includes(origin.hostname))throw new Error("O alvo precisa usar HTTPS ou localhost.");
const requests=Math.min(10_000,Math.max(10,Number(process.env.LOAD_TEST_REQUESTS??500)));
const concurrency=Math.min(100,Math.max(1,Number(process.env.LOAD_TEST_CONCURRENCY??20)));
const latencies=[];let failures=0;let next=0;
async function runner(){while(next<requests){next+=1;const started=performance.now();try{const response=await fetch(new URL('/health',origin),{signal:AbortSignal.timeout(5_000)});if(!response.ok)failures+=1;}catch{failures+=1;}latencies.push(performance.now()-started);}}
await Promise.all(Array.from({length:concurrency},()=>runner()));latencies.sort((a,b)=>a-b);
const p95=Math.round(latencies[Math.min(latencies.length-1,Math.floor(latencies.length*.95))]??0);
const report={kind:"synthetic-health-smoke",targetOrigin:origin.origin,requests,concurrency,failures,p95Ms:p95,executedAt:new Date().toISOString()};
process.stdout.write(`${JSON.stringify(report,null,2)}\n`);if(failures>0)process.exitCode=1;
