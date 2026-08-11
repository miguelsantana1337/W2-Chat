import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import type { NotificationRepository } from "../repositories/notification.repository.js";

interface NotificationJob { id: string; template_key: string; template_version: number; encrypted_recipient: string; variables: Record<string,string>; trusted_action_origin: string | null; attempts: number; }

function render(template: string, variables: Record<string,string>) {
  return template.replace(/\{\{([a-z0-9_]+)\}\}/gi, (_token, key: string) => {
    const value = variables[key]; if (value === undefined) throw new Error(`NOTIFICATION_VARIABLE_MISSING:${key}`); return value;
  });
}

export class NotificationWorker {
  private timer?: NodeJS.Timeout; private active?: Promise<number>;
  constructor(private readonly repository: NotificationRepository) {}
  get configured() { return Boolean(env.TRANSACTIONAL_EMAIL_ENDPOINT && env.TRANSACTIONAL_EMAIL_API_KEY && env.TRANSACTIONAL_EMAIL_FROM); }
  start() { if (this.timer) return; this.timer=setInterval(()=>void this.runUntilIdle(),Math.max(30_000,env.WEBHOOK_POLL_INTERVAL_MS*10)); this.timer.unref(); void this.runUntilIdle(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer=undefined; }
  runUntilIdle(maxBatches=5) { if (this.active) return this.active; this.active=this.drain(maxBatches).finally(()=>{this.active=undefined;}); return this.active; }
  private async drain(maxBatches:number) {
    const db=this.repository.database();
    if (!this.configured) return 0;
    if (env.PUBLIC_BASE_URL) await this.repository.enqueueConnectionAlerts(env.PUBLIC_BASE_URL);
    let processed=0;
    for (let batch=0;batch<maxBatches;batch+=1) {
      const claimed=await db.rpc("claim_transactional_notifications",{p_limit:10}); if(claimed.error) throw claimed.error;
      const jobs=(claimed.data??[]) as NotificationJob[]; if(!jobs.length) break;
      for(const job of jobs) try {
        const template=await this.repository.template(job.template_key,job.template_version);
        const action=job.variables.action_url;
        if(action && (!job.trusted_action_origin || new URL(action).origin!==job.trusted_action_origin)) throw new Error("NOTIFICATION_ACTION_ORIGIN_INVALID");
        const recipient=this.repository.decryptRecipient(job.encrypted_recipient); if(!recipient) throw new Error("NOTIFICATION_RECIPIENT_INVALID");
        const response=await fetch(env.TRANSACTIONAL_EMAIL_ENDPOINT!,{method:"POST",headers:{authorization:`Bearer ${env.TRANSACTIONAL_EMAIL_API_KEY}`,"content-type":"application/json"},
          body:JSON.stringify({from:env.TRANSACTIONAL_EMAIL_FROM,to:recipient,subject:render(template.subject_template,job.variables),text:render(template.body_template,job.variables),idempotencyKey:job.id})});
        if(!response.ok) throw new Error(`EMAIL_PROVIDER_${response.status}`);
        const body=await response.json().catch(()=>({})) as {id?:string};
        const accepted = await db.from("transactional_notification_outbox").update({status:"accepted",accepted_at:new Date().toISOString(),provider_message_id:body.id??null,last_error:null,locked_at:null}).eq("id",job.id);
        if (accepted.error) throw accepted.error;
        processed+=1;
      } catch(error) {
        const terminal=job.attempts>=8; await db.from("transactional_notification_outbox").update({status:terminal?"dead_letter":"failed",
          available_at:new Date(Date.now()+Math.min(3_600_000,2**job.attempts*30_000)).toISOString(),locked_at:null,last_error:(error instanceof Error?error.message:"NOTIFICATION_FAILED").slice(0,500)}).eq("id",job.id);
        logger.error({notificationId:job.id,errorCode:error instanceof Error?error.message:"NOTIFICATION_FAILED"},"Falha transacional sem destinatário no log");
      }
    }
    return processed;
  }
}
