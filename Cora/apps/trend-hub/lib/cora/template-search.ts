import {CARD_FONTS} from './model';

export const TEMPLATE_LABELS={editorial:'에디토리얼',minimal:'미니멀',bold:'볼드'} as const;
export type TemplateSearchItem={name:string;design:{ratio:string;template:keyof typeof TEMPLATE_LABELS;font?:string}};

/** F021: a template matches when every word of the query appears in its name, ratio, design or font name. */
export function templateMatches(t:TemplateSearchItem,query:string){
 const hay=`${t.name} ${t.design.ratio} ${TEMPLATE_LABELS[t.design.template]} ${t.design.template} ${CARD_FONTS.find(f=>f.id===t.design.font)?.label??''}`.toLowerCase();
 return query.toLowerCase().split(/\s+/).filter(Boolean).every(w=>hay.includes(w));
}
