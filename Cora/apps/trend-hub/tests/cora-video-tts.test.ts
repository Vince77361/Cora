import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {syntheticTts,openaiTts,ttsFromEnv,wavSeconds,silentWav,OPENAI_VOICES} from '../lib/cora/video/tts';

async function dir(){return mkdtemp(path.join(tmpdir(),'cora-tts-'));}

test('silent WAV bytes report their own length',()=>{
 assert.equal(Math.round(wavSeconds(silentWav(2.5))*100)/100,2.5);
 assert.throws(()=>wavSeconds(Buffer.from('not a wav')),/WAV/);
});

test('the synthetic voice makes a silent file as long as the estimated reading time, with no network',async()=>{
 const d=await dir();try{
  const r=await syntheticTts().synthesize('평일 점심, 5분이면 받아 가요.',path.join(d,'a.wav'));
  assert(r.seconds>=1&&r.seconds<6);assert.equal(Math.round(wavSeconds(await readFile(r.file))*10),Math.round(r.seconds*10));
 }finally{await rm(d,{recursive:true,force:true});}
});

test('OpenAI speech is requested with the key in the header only, and the WAV length becomes the scene timing',async()=>{
 const d=await dir();const calls:{url:string;init:RequestInit}[]=[];
 const transport=(async (url:string,init:RequestInit)=>{calls.push({url,init});return new Response(silentWav(1.8),{status:200,headers:{'content-type':'audio/wav'}});}) as typeof fetch;
 try{
  const r=await openaiTts({apiKey:'synthetic-openai-key',transport}).synthesize('라떼 4,500원입니다.',path.join(d,'b.wav'),{voice:'nova',speed:1.1});
  assert.equal(calls.length,1);assert.equal(calls[0].url,'https://api.openai.com/v1/audio/speech');
  assert.equal(new Headers(calls[0].init.headers).get('authorization'),'Bearer synthetic-openai-key');
  const body=JSON.parse(String(calls[0].init.body));
  assert.deepEqual({input:body.input,voice:body.voice,response_format:body.response_format,speed:body.speed},{input:'라떼 4,500원입니다.',voice:'nova',response_format:'wav',speed:1.1});
  assert.equal(String(calls[0].init.body).includes('synthetic-openai-key'),false);
  assert.equal(Math.round(r.seconds*10),18);
 }finally{await rm(d,{recursive:true,force:true});}
});

test('provider errors never echo the key or the provider message, and bad voices or empty text are refused',async()=>{
 const d=await dir();
 const fail=(async ()=>new Response(JSON.stringify({error:{message:'Incorrect API key provided: synthetic-openai-key'}}),{status:401})) as typeof fetch;
 try{
  await assert.rejects(()=>openaiTts({apiKey:'synthetic-openai-key',transport:fail}).synthesize('안녕하세요.',path.join(d,'c.wav')),e=>e instanceof Error&&!e.message.includes('synthetic-openai-key')&&!e.message.includes('Incorrect')&&/음성/.test(e.message));
  await assert.rejects(()=>openaiTts({apiKey:'k',transport:fail}).synthesize('안녕하세요.',path.join(d,'d.wav'),{voice:'robot'}),/목소리/);
  await assert.rejects(()=>syntheticTts().synthesize('  ',path.join(d,'e.wav')),/낭독/);
  assert(OPENAI_VOICES.includes('alloy'));
 }finally{await rm(d,{recursive:true,force:true});}
});

test('environment picks OpenAI only when asked and keyed; otherwise the synthetic voice',()=>{
 assert.equal(ttsFromEnv({}).id,'synthetic');
 assert.equal(ttsFromEnv({CORA_TTS:'openai',CORA_OPENAI_API_KEY:'k'}).id,'openai');
 assert.throws(()=>ttsFromEnv({CORA_TTS:'openai'}),/CORA_OPENAI_API_KEY/);
 assert.throws(()=>ttsFromEnv({CORA_TTS:'elevenlabs'}),/CORA_TTS/);
});
