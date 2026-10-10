import type {CampaignEntry} from './campaign-model';
import type {StrategyBrief} from './strategy-model';
import type {BrandRules} from './brand-rules';

/** Selected editorial intent for a renderer. No credential, scheduler or posting authority. */
export interface ProductionPacket {
  format:'cora-editor-handoff-v1';
  clientId:string;
  campaign:CampaignEntry;
  brief:Pick<StrategyBrief,'id'|'version'|'profileVersion'|'brandVersion'|'answers'|'knowledge'>;
  brandRules:BrandRules;
  policy:{automaticGeneration:false;publishing:false};
}
export interface ProductionRequest {
  id:string;version:number;status:'waiting'|'cancelled';createdAt:string;updatedAt:string;
  packet:ProductionPacket;
}
export interface ProductionRequestView extends ProductionRequest {
  current:boolean;
  reason:string;
}
