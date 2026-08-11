import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import type { GovernanceRepository } from "../repositories/governance.repository.js";

interface RetentionJob { id:string;workspace_id:string;category:string;cutoff_at:string;attempts:number; }
interface SubjectJob { id:string;workspace_id:string;contact_id:string;request_type:"export"|"delete"|"anonymize";attempts:number; }

export class GovernanceWorker {
  private timer?:NodeJS.Timeout; private active?:Promise<{retention:number;subjects:number}>;
  constructor(private readonly repository:GovernanceRepository){}
  start(){if(this.timer)return;this.timer=setInterval(()=>void this.runUntilIdle(),Math.max(60_000,env.WEBHOOK_POLL_INTERVAL_MS*20));this.timer.unref();void this.runUntilIdle();}
  stop(){if(this.timer)clearInterval(this.timer);this.timer=undefined;}
  runUntilIdle(maxBatches=5){if(this.active)return this.active;this.active=this.drain(maxBatches).finally(()=>{this.active=undefined;});return this.active;}

  private async drain(maxBatches:number){const db=this.repository.database();let retention=0;let subjects=0;
    for(let batch=0;batch<maxBatches;batch+=1){const claimed=await db.rpc("claim_retention_jobs",{p_limit:5});if(claimed.error)throw claimed.error;
      const jobs=(claimed.data??[]) as RetentionJob[];if(!jobs.length)break;
      for(const job of jobs)try{if(await this.repository.hasLegalHold(job.workspace_id,job.category))throw new Error("LEGAL_HOLD_ACTIVE");
        const storageTargets=await this.repository.retentionStorageTargets(job);let deleted=0;
        for(const storage of storageTargets){for(let offset=0;offset<storage.paths.length;offset+=500){const paths=storage.paths.slice(offset,offset+500);const result=await db.storage.from(storage.bucket).remove(paths);if(result.error)throw result.error;deleted+=paths.length;}}
        const completed=await db.rpc("complete_retention_job",{p_job_id:job.id,p_storage_deleted_count:deleted});if(completed.error)throw completed.error;retention+=1;
      }catch(error){const terminal=job.attempts>=5;const failed=await db.from("retention_jobs").update({status:terminal?"dead_letter":"failed",locked_at:null,
          available_at:new Date(Date.now()+Math.min(3_600_000,2**job.attempts*60_000)).toISOString(),last_error:(error instanceof Error?error.message:"RETENTION_FAILED").slice(0,500)}).eq("id",job.id);
        if(failed.error)logger.error({retentionJobId:job.id,errorCode:"RETENTION_STATE_WRITE_FAILED"},"Falha ao persistir descarte");
        logger.error({retentionJobId:job.id,errorCode:error instanceof Error?error.message:"RETENTION_FAILED"},"Falha de retenção sem conteúdo no log");}}
    for(let batch=0;batch<maxBatches;batch+=1){const claimed=await db.rpc("claim_subject_requests",{p_limit:5});if(claimed.error)throw claimed.error;
      const jobs=(claimed.data??[]) as SubjectJob[];if(!jobs.length)break;
      for(const job of jobs)try{if(job.request_type==="export"){const payload=await this.repository.subjectExportPayload(job);const path=`${job.workspace_id}/${job.id}.json`;
          const upload=await db.storage.from("subject-exports").upload(path,JSON.stringify(payload),{contentType:"application/json",upsert:true});if(upload.error)throw upload.error;
          await this.repository.completeSubjectExport(job,path);
        }else{if(await this.repository.hasLegalHold(job.workspace_id,"subject",job.contact_id))throw new Error("SUBJECT_LEGAL_HOLD_ACTIVE");
          const paths=await this.repository.subjectStoragePaths(job);for(let offset=0;offset<paths.length;offset+=500){const removed=await db.storage.from("lead-media").remove(paths.slice(offset,offset+500));if(removed.error)throw removed.error;}
          const completed=await db.rpc("anonymize_subject_request",{p_request_id:job.id});if(completed.error)throw completed.error;}subjects+=1;
      }catch(error){const terminal=job.attempts>=5;const failed=await db.from("data_subject_requests").update({status:"failed",locked_at:null,
          available_at:terminal?new Date(Date.now()+365*86_400_000).toISOString():new Date(Date.now()+Math.min(3_600_000,2**job.attempts*60_000)).toISOString(),
          last_error:(terminal?"DEAD_LETTER:":"")+(error instanceof Error?error.message:"SUBJECT_REQUEST_FAILED").slice(0,500)}).eq("id",job.id);
        if(failed.error)logger.error({subjectRequestId:job.id,errorCode:"SUBJECT_STATE_WRITE_FAILED"},"Falha ao persistir solicitação");
        logger.error({subjectRequestId:job.id,errorCode:error instanceof Error?error.message:"SUBJECT_REQUEST_FAILED"},"Falha de titular sem conteúdo no log");}}
    const finalized=await db.rpc("finalize_workspace_deletions");if(finalized.error)throw finalized.error;
    return{retention,subjects};}
}
