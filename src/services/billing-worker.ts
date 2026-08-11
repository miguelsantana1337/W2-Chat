import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import type { BillingRepository } from "../repositories/billing.repository.js";
import type { NotificationRepository } from "../repositories/notification.repository.js";

interface BillingJob { id:string;workspace_id:string|null;subscription_status:string;attempts:number; }
export class BillingWorker {
  private timer?:NodeJS.Timeout; private active?:Promise<number>;
  constructor(private readonly billing:BillingRepository,private readonly notifications:NotificationRepository){}
  start(){if(this.timer)return;this.timer=setInterval(()=>void this.runUntilIdle(),Math.max(30_000,env.WEBHOOK_POLL_INTERVAL_MS*10));this.timer.unref();void this.runUntilIdle();}
  stop(){if(this.timer)clearInterval(this.timer);this.timer=undefined;}
  runUntilIdle(maxBatches=5){if(this.active)return this.active;this.active=this.drain(maxBatches).finally(()=>{this.active=undefined;});return this.active;}
  private async drain(maxBatches:number){const db=this.billing.database();let processed=0;
    for(let batch=0;batch<maxBatches;batch+=1){const claimed=await db.rpc("claim_billing_events",{p_limit:10});if(claimed.error)throw claimed.error;
      const jobs=(claimed.data??[]) as BillingJob[];if(!jobs.length)break;
      for(const job of jobs)try{const applied=await db.rpc("apply_billing_event",{p_event_id:job.id});if(applied.error)throw applied.error;
        const workspaceId=(applied.data as {workspaceId?:string}|null)?.workspaceId??job.workspace_id;
        if(workspaceId&&env.PUBLIC_BASE_URL){const recipient=await this.notifications.ownerRecipient(workspaceId);if(recipient)await this.notifications.enqueue({workspaceId,eventKey:`billing:${job.id}`,
          recipient,templateKey:job.subscription_status==="past_due"?"payment_failed":"subscription_changed",variables:job.subscription_status==="past_due"
            ?{action_url:`${env.PUBLIC_BASE_URL}/#billing`}:{subscription_status:job.subscription_status,action_url:`${env.PUBLIC_BASE_URL}/#billing`},trustedActionOrigin:new URL(env.PUBLIC_BASE_URL).origin});}
        processed+=1;
      }catch(error){const terminal=job.attempts>=8;const failed=await db.from("billing_webhook_events").update({status:terminal?"dead_letter":"failed",available_at:new Date(Date.now()+Math.min(3_600_000,2**job.attempts*30_000)).toISOString(),locked_at:null,last_error:(error instanceof Error?error.message:"BILLING_FAILED").slice(0,1000)}).eq("id",job.id);if(failed.error)logger.error({billingEventId:job.id,errorCode:"BILLING_FAILURE_STATE_WRITE_FAILED"},"Falha ao persistir estado do evento de billing");logger.error({billingEventId:job.id,errorCode:error instanceof Error?error.message:"BILLING_FAILED"},"Falha em evento de billing");}
    }return processed;}
}
