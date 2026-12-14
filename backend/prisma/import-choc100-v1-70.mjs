#!/usr/bin/env node
// Guarded, idempotent production importer for the validated 70-profile choc100 batch.
// Default operation is a read-only production dry run. No migrations are run.
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, readdir, rmdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire('/app/package.json');
const { Pool } = require('pg');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BATCH = 'choc100-v1-20261206';
const TOTAL = 70, PHOTO_COUNT = 140, OLD_BATCH = 'choc50-v1';
const PRODUCTION_HOST = 'chocolate-postgres-chemicalromance2026.i.aivencloud.com';
const PRODUCTION_DATABASE = 'defaultdb';
const CONFIRMATION = BATCH + '@' + PRODUCTION_HOST + '/' + PRODUCTION_DATABASE;
const AUTHORIZED_VIEWER_ID = 'ce895e52-aa6a-44d1-8745-225e36202fb4';
const DATING_INTENTS = new Set(['casual','flirting','exploring','serious','marriage']);
const MODES = new Set(['algorithmic','browse','kismat']), RADII = new Set([5,10,25,50,100]);
const OPTIONS = {
  genders:new Set(['Man','Woman']),
  meeting:new Set(['Women','Men','Non-binary People','Everyone','Prefer not to say']),
  languages:new Set(['English','Hindi','Bengali','Tamil','Telugu','Marathi','Gujarati','Kannada','Urdu','Other']),
  interests:new Set(['Music','Travel','Fitness','Food','Movies','Books','Art','Gaming','Nature','Technology','Pets','Spirituality']),
  lifestyles:new Set(['Active','Relaxed','Social','Homebody','Adventurous','Balanced','Career-focused']),
  values:new Set(['Honesty','Emotional connection','Humour','Ambition','Family','Kindness','Stability','Adventure','Intellectual chemistry','Affection']),
  conversationStyles:new Set(['Deep conversations','Playful banter','Spontaneous chats','Meaningful topics','Light and fun','A bit of everything']),
  prompts:new Set(['A little thing that makes me happy...','My ideal weekend looks like...',"Something I'd love to share with someone..."]),
};
const CITY_BOUNDS={
  Delhi:{minLat:28.4,maxLat:28.9,minLon:76.8,maxLon:77.4},
  Ghaziabad:{minLat:28.5,maxLat:28.9,minLon:77.2,maxLon:77.6},
  Noida:{minLat:28.35,maxLat:28.75,minLon:77.2,maxLon:77.6},
};
function fail(message){throw new Error(message);}
function sha256(value){return createHash('sha256').update(value).digest('hex');}
function jpegDimensions(bytes){
  if(bytes.length<4||bytes[0]!==0xff||bytes[1]!==0xd8||bytes.at(-2)!==0xff||bytes.at(-1)!==0xd9)fail('Photo is not a complete JPEG.');
  const markers=new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);let i=2;
  while(i+4<=bytes.length){
    if(bytes[i]!==0xff){i++;continue;}
    while(i<bytes.length&&bytes[i]===0xff)i++;
    const marker=bytes[i++];
    if(marker===0xd9||marker===0xda)break;
    if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
    if(i+2>bytes.length)break;
    const length=bytes.readUInt16BE(i);
    if(length<2||i+length>bytes.length)break;
    if(markers.has(marker)){if(length<7)break;return {height:bytes.readUInt16BE(i+3),width:bytes.readUInt16BE(i+5)};}
    i+=length;
  }
  fail('JPEG has no valid frame dimensions.');
}
function deterministicUuid(key){
  const bytes=createHash('sha256').update(BATCH+':'+key).digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|80;bytes[8]=(bytes[8]&63)|128;
  const h=bytes.toString('hex');
  return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
function ageAt(dob,reference=new Date()){
  const [y,m,d]=dob.split('-').map(Number);let age=reference.getUTCFullYear()-y;
  if(reference.getUTCMonth()+1<m||(reference.getUTCMonth()+1===m&&reference.getUTCDate()<d))age--;
  return age;
}
function contactFor(ref,index){
  return {email:ref+'@example.invalid',mobileNumber:'+000'+String(202612060000+index+1).padStart(12,'0')};
}
function normalizeManifest(doc){
  if(doc.syntheticBatchId!==BATCH||doc.manifestVersion!==2)fail('Active manifest batch/version mismatch.');
  if(!Array.isArray(doc.profiles)||doc.profiles.length!==TOTAL)fail('Active manifest must contain exactly 70 profiles.');
  const refs=new Set(),ids=new Set(),emails=new Set(),mobiles=new Set(),names=new Set(),hashes=new Set(),paths=new Set();
  const counts={gender:{Man:0,Woman:0},intent:{casual:0,flirting:0,exploring:0,serious:0,marriage:0},city:{Delhi:0,Ghaziabad:0,Noida:0}},profiles=[];
  for(const [index,item] of doc.profiles.entries()){
    const ref=item.syntheticRefId,p=item.profile,d=item.discovery,loc=item.location;
    if(typeof ref!=='string'||!ref.startsWith(BATCH+'-')||refs.has(ref)||item.syntheticBatchId!==BATCH||item.userId!==p?.userId)fail('Synthetic identity mapping or reference is invalid.');
    if(!/^[0-9a-f-]{36}$/i.test(item.userId||'')||ids.has(item.userId))fail(ref+': invalid or duplicate user UUID.');
    refs.add(ref);ids.add(item.userId);
    if(!OPTIONS.genders.has(p.genderIdentity)||!Number.isInteger(p.age)||p.age<18||ageAt(p.dateOfBirth)!==p.age)fail(ref+': unsupported gender or adult age/date mismatch.');
    if(!p.displayName||p.displayName.length>30||!p.bio||p.bio.length>300||!OPTIONS.prompts.has(p.selectedPrompt)||!p.promptAnswer||!p.bio.includes(p.promptAnswer)||p.completedAt!==null)fail(ref+': profile fields do not match supported conventions.');
    const check=(field,allowed)=>{const a=p[field];if(!Array.isArray(a)||!a.length||new Set(a).size!==a.length||a.some(v=>!allowed.has(v)))fail(ref+': invalid '+field+' options.');};
    for(const [field,allowed] of Object.entries({interestedIn:OPTIONS.meeting,languages:OPTIONS.languages,interests:OPTIONS.interests,lifestyles:OPTIONS.lifestyles,values:OPTIONS.values,conversationStyles:OPTIONS.conversationStyles}))check(field,allowed);
    if(!DATING_INTENTS.has(d.intent)||!MODES.has(d.mode)||d.mode!=='algorithmic'||!RADII.has(d.nearbyRadiusKm)||!RADII.has(d.searchRadiusKm)||d.discoverable!==true)fail(ref+': unsupported intent/mode/radius.');
    const b=CITY_BOUNDS[loc?.city],lat=Number(loc?.latitude),lon=Number(loc?.longitude);
    if(!b||loc.country!=='India'||!loc.neighborhood||!Number.isFinite(lat)||!Number.isFinite(lon)||lat<b.minLat||lat>b.maxLat||lon<b.minLon||lon>b.maxLon)fail(ref+': invalid city or coordinates.');
    counts.gender[p.genderIdentity]++;counts.intent[d.intent]++;counts.city[loc.city]++;
    const c=contactFor(ref,index);
    if(emails.has(c.email)||mobiles.has(c.mobileNumber)||names.has(p.displayName))fail(ref+': duplicate generated synthetic identity.');
    emails.add(c.email);mobiles.add(c.mobileNumber);names.add(p.displayName);
    if(!Array.isArray(item.photos?.items)||item.photos.items.length!==2)fail(ref+': exactly two photos required.');
    const photos=[];
    for(const [i,photo] of item.photos.items.entries()){
      const slot=i+1;
      if(photo.slot!==slot||photo.position!==i||photo.isMain!==(slot===1)||photo.status!=='generated'||photo.format!=='jpeg'||photo.mimeType!=='image/jpeg'||photo.width!==512||photo.height!==512||!/^[a-f0-9]{64}$/.test(photo.sha256||''))fail(ref+': invalid photo metadata.');
      if(paths.has(photo.relativePath)||hashes.has(photo.sha256))fail(ref+': duplicate photo path or hash.');
      paths.add(photo.relativePath);hashes.add(photo.sha256);photos.push({...photo});
    }
    if(!photos[1].usedReferenceImage||photos[1].reference?.sourceSha256!==photos[0].sha256||photos[1].reference?.field!=='input_image_0')fail(ref+': identity-reference association is invalid.');
    profiles.push({ref,batchId:BATCH,userId:item.userId,user:{id:item.userId,fullName:p.displayName,...c,dateOfBirth:p.dateOfBirth},profile:p,discovery:d,location:{...loc,latitude:lat,longitude:lon},photos});
  }
  const intents={casual:20,flirting:20,exploring:20,serious:10,marriage:0};
  if(refs.size!==70||hashes.size!==140||counts.gender.Man!==40||counts.gender.Woman!==30||JSON.stringify(counts.intent)!==JSON.stringify(intents)||counts.city.Delhi!==28||counts.city.Ghaziabad!==28||counts.city.Noida!==14)fail('Manifest uniqueness or distributions differ from the preserved 70-profile batch.');
  return {profiles,counts};
}
async function loadPhotos(profiles,photosRoot){
  const files=[],root=path.resolve(photosRoot);
  for(const p of profiles)for(const photo of p.photos){
    if(typeof photo.relativePath!=='string'||path.isAbsolute(photo.relativePath)||photo.relativePath.split(/[\\/]/).includes('..'))fail(p.ref+': unsafe photo path.');
    const src=path.resolve(root,photo.relativePath);if(!src.startsWith(root+path.sep))fail(p.ref+': photo path escapes staging root.');
    const bytes=await readFile(src),dimensions=jpegDimensions(bytes),hash=sha256(bytes);
    if(dimensions.width!==512||dimensions.height!==512||hash!==photo.sha256||bytes.length!==photo.sizeBytes)fail(p.ref+': JPEG dimensions, size or SHA-256 mismatch.');
    const f={profile:p,photo,bytes,hash,dimensions};
    f.assetId=deterministicUuid(p.ref+':photo:'+photo.slot);
    f.profilePhotoId=deterministicUuid(p.ref+':profile-photo:'+photo.slot);
    f.storageKey='photos/'+p.user.id+'/'+f.assetId+'.jpg';
    files.push(f);
  }
  if(files.length!==140||new Set(files.map(f=>f.hash)).size!==140)fail('Expected 140 unique decoded JPEGs.');
  return files;
}
function parseArgs(){
  const a=process.argv.slice(2),apply=a.includes('--apply');
  if(apply&&a.includes('--dry-run'))fail('Choose one importer mode.');
  const value=(key,fallback)=>{const x=a.find(v=>v.startsWith('--'+key+'='));return x?path.resolve(x.slice(key.length+3)):fallback;};
  return {apply,manifest:value('manifest',path.join(ROOT,'profiles-choc100-v1-20261206.json')),photosRoot:value('photos-root',ROOT)};
}
async function allowlistCheck(){
  const code=await readFile('/app/dist/discovery/synthetic-profile-authorization.js','utf8');
  const ids=code.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi)||[];
  if(ids.length!==1||ids[0].toLowerCase()!==AUTHORIZED_VIEWER_ID)fail('Running backend bundle does not contain exactly the approved sole viewer allowlist.');
}
async function verifySchema(client){
  await client.query('SELECT PostGIS_Full_Version()');
  const m=await client.query('SELECT 1 FROM "_prisma_migrations" WHERE "migration_name"=$1 AND "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL LIMIT 1',['20261127120000_synthetic_user_markers']);
  if(!m.rowCount)fail('Synthetic-marker migration is absent; importer never runs migrations.');
  const names=['User','Profile','ProfileMeetingPreference','ProfileLanguage','ProfileInterest','ProfileLifestyle','ProfileValue','ProfileConversationStyle','DatingIntentSelection','DiscoveryModeSelection','ProfileGeoLocation','DiscoverySearchPreference','MediaAsset','ProfilePhoto','VerificationSession','HumanVerification','MediaStorageQuota'];
  const t=await client.query('SELECT count(*)::int count FROM pg_class WHERE relkind IN (\'r\',\'p\') AND relname=ANY($1::text[])',[names]);
  if(t.rows[0].count!==names.length)fail('Production schema is missing required tables.');
}
async function getBatchRows(c){return c.query('SELECT "id","fullName","email","mobileNumber","dateOfBirth","passwordHash","emailVerified","mobileVerified","accountStatus","isSynthetic","syntheticBatchId","syntheticRefId" FROM "User" WHERE "isSynthetic"=true AND "syntheticBatchId"=$1',[BATCH]);}
async function identityCollisions(c,profiles){
  const ids=profiles.map(p=>p.user.id),emails=profiles.map(p=>p.user.email),mobiles=profiles.map(p=>p.user.mobileNumber),refs=profiles.map(p=>p.ref);
  return (await c.query('SELECT "id","email","mobileNumber","isSynthetic","syntheticBatchId","syntheticRefId" FROM "User" WHERE "id"=ANY($1::uuid[]) OR "email"=ANY($2::text[]) OR "mobileNumber"=ANY($3::text[]) OR "syntheticRefId"=ANY($4::text[])',[ids,emails,mobiles,refs])).rows;
}
async function assertAssetNoCollisions(c,profiles,files){
  const pa=files.map(f=>f.assetId),fa=profiles.map(p=>deterministicUuid(p.ref+':verification-asset'));
  const pp=files.map(f=>f.profilePhotoId),vs=profiles.map(p=>deterministicUuid(p.ref+':verification-session')),hv=profiles.map(p=>deterministicUuid(p.ref+':verification'));
  const keys=[...files.map(f=>f.storageKey),...profiles.map(p=>'age-interviews/'+p.user.id+'/'+deterministicUuid(p.ref+':verification-asset')+'.mp4')];
  const a=await c.query('SELECT "id" FROM "MediaAsset" WHERE "id"=ANY($1::uuid[]) OR "id"=ANY($2::uuid[]) OR "storageKey"=ANY($3::text[])',[pa,fa,keys]);
  const b=await c.query('SELECT "id" FROM "ProfilePhoto" WHERE "id"=ANY($1::uuid[])',[pp]);
  const d=await c.query('SELECT "id" FROM "VerificationSession" WHERE "id"=ANY($1::uuid[])',[vs]);
  const e=await c.query('SELECT "id" FROM "HumanVerification" WHERE "id"=ANY($1::uuid[])',[hv]);
  if(a.rowCount||b.rowCount||d.rowCount||e.rowCount)fail('Deterministic media/verification collision exists; no overwrite allowed.');
}
async function batchCounts(c,profiles){
  const ids=profiles.map(p=>p.user.id);
  const sql='SELECT '+
  '(SELECT count(*)::int FROM "User" WHERE "id"=ANY($1::uuid[]) AND "isSynthetic"=true AND "syntheticBatchId"=$2) users,'+
  '(SELECT count(DISTINCT "syntheticRefId")::int FROM "User" WHERE "id"=ANY($1::uuid[]) AND "syntheticRefId"=ANY($3::text[])) refs,'+
  '(SELECT count(*)::int FROM "Profile" WHERE "userId"=ANY($1::uuid[]) AND "completedAt" IS NOT NULL) profiles,'+
  '(SELECT count(*)::int FROM "Profile" WHERE "userId"=ANY($1::uuid[]) AND "genderIdentity"=\'Man\') men,'+
  '(SELECT count(*)::int FROM "Profile" WHERE "userId"=ANY($1::uuid[]) AND "genderIdentity"=\'Woman\') women,'+
  '(SELECT count(*)::int FROM "ProfileLanguage" WHERE "userId"=ANY($1::uuid[])) languages,'+
  '(SELECT count(*)::int FROM "ProfileInterest" WHERE "userId"=ANY($1::uuid[])) interests,'+
  '(SELECT count(*)::int FROM "ProfileLifestyle" WHERE "userId"=ANY($1::uuid[])) lifestyles,'+
  '(SELECT count(*)::int FROM "ProfileValue" WHERE "userId"=ANY($1::uuid[])) values_count,'+
  '(SELECT count(*)::int FROM "ProfileConversationStyle" WHERE "userId"=ANY($1::uuid[])) conversations,'+
  '(SELECT count(*)::int FROM "ProfileMeetingPreference" WHERE "userId"=ANY($1::uuid[])) meetings,'+
  '(SELECT count(*)::int FROM "DatingIntentSelection" WHERE "userId"=ANY($1::uuid[])) intents,'+
  '(SELECT count(*)::int FROM "DiscoveryModeSelection" WHERE "userId"=ANY($1::uuid[])) modes,'+
  '(SELECT count(*)::int FROM "ProfilePhoto" WHERE "userId"=ANY($1::uuid[])) photos,'+
  '(SELECT count(*)::int FROM "MediaAsset" WHERE "userId"=ANY($1::uuid[]) AND "type"=\'PROFILE_PHOTO\' AND "processingStatus"=\'READY\') ready_assets,'+
  '(SELECT count(*)::int FROM "ProfileGeoLocation" WHERE "userId"=ANY($1::uuid[]) AND "location" IS NOT NULL) locations,'+
  '(SELECT count(*)::int FROM "DiscoverySearchPreference" WHERE "userId"=ANY($1::uuid[]) AND "location" IS NOT NULL) search_preferences,'+
  '(SELECT count(*)::int FROM "HumanVerification" WHERE "userId"=ANY($1::uuid[]) AND "provider"=\'synthetic-fixture-v1\' AND "status"=\'VERIFIED\' AND "mediaProcessingStatus"=\'READY\') fixtures,'+
  '(SELECT count(*)::int FROM "ProfileReaction" WHERE "actorId"=ANY($1::uuid[]) OR "targetId"=ANY($1::uuid[])) reactions,'+
  '(SELECT count(*)::int FROM "ProfileReactionHistory" WHERE "actorId"=ANY($1::uuid[]) OR "targetId"=ANY($1::uuid[])) reaction_history,'+
  '(SELECT count(*)::int FROM "Match" WHERE "firstUserId"=ANY($1::uuid[]) OR "secondUserId"=ANY($1::uuid[])) matches,'+
  '(SELECT count(*)::int FROM "Notification" WHERE "recipientId"=ANY($1::uuid[]) OR "actorId"=ANY($1::uuid[])) notifications';
  return (await c.query(sql,[ids,BATCH,profiles.map(p=>p.ref)])).rows[0];
}
function dimensions(profiles){
  const sum=k=>profiles.reduce((n,p)=>n+p.profile[k].length,0);
  return {languages:sum('languages'),interests:sum('interests'),lifestyles:sum('lifestyles'),values_count:sum('values'),conversations:sum('conversationStyles'),meetings:sum('interestedIn')};
}
function assertBatchCounts(x,profiles){
  const want={users:70,refs:70,profiles:70,men:40,women:30,intents:70,modes:70,photos:140,ready_assets:140,locations:70,search_preferences:70,fixtures:70,reactions:0,reaction_history:0,matches:0,notifications:0,...dimensions(profiles)};
  for(const [k,v] of Object.entries(want))if(x[k]!==v)fail('Database batch verification failed for '+k+'.');
}
async function baselines(c){
  const genuine=await c.query("SELECT md5(coalesce(string_agg(concat_ws(chr(31),u.\"id\",u.\"fullName\",u.\"email\",u.\"mobileNumber\",u.\"accountStatus\",u.\"tokenVersion\",p.\"displayName\",p.\"genderIdentity\",hv.\"status\"::text,hv.\"mediaProcessingStatus\"::text),chr(10) ORDER BY u.\"id\",hv.\"id\"),chr(1))) value FROM \"User\" u LEFT JOIN \"Profile\" p ON p.\"userId\"=u.\"id\" LEFT JOIN \"HumanVerification\" hv ON hv.\"userId\"=u.\"id\" WHERE u.\"isSynthetic\"=false OR u.\"isSynthetic\" IS NULL");
  const old=await c.query("SELECT count(DISTINCT u.\"id\")::int profiles,count(DISTINCT pp.\"id\")::int photos,md5(coalesce(string_agg(concat_ws(chr(31),u.\"id\",u.\"syntheticRefId\",u.\"fullName\",u.\"email\",u.\"mobileNumber\",p.\"displayName\",p.\"genderIdentity\",p.\"bio\",pp.\"id\",pp.\"position\",ma.\"id\",ma.\"storageKey\",ma.\"format\",ma.\"storedSizeBytes\"),chr(10) ORDER BY u.\"id\",pp.\"position\"),chr(1))) value FROM \"User\" u JOIN \"Profile\" p ON p.\"userId\"=u.\"id\" LEFT JOIN \"ProfilePhoto\" pp ON pp.\"userId\"=u.\"id\" LEFT JOIN \"MediaAsset\" ma ON ma.\"id\"=pp.\"assetId\" WHERE u.\"isSynthetic\"=true AND u.\"syntheticBatchId\"=$1",[OLD_BATCH]);
  return {genuine:genuine.rows[0].value,old:old.rows[0].value,oldProfiles:old.rows[0].profiles,oldPhotos:old.rows[0].photos};
}
function storagePath(root,key){
  if(typeof key!=='string'||!/^photos\/[0-9a-f-]+\/[0-9a-f-]+\.jpg$/.test(key))fail('Unsafe media storage key.');
  const base=path.resolve(root),dest=path.resolve(base,key);if(!dest.startsWith(base+path.sep))fail('Media path escapes storage root.');return dest;
}
async function checkStorage(root,apply){
  const base=path.resolve(root),rs=await lstat(base).catch(()=>null);
  if(!rs?.isDirectory()||rs.isSymbolicLink())fail('Existing media root is unavailable.');
  const pd=path.join(base,'photos'),ps=await lstat(pd).catch(()=>null);
  if(!ps?.isDirectory()||ps.isSymbolicLink()||(ps.mode&0o027)!==0)fail('Existing private photos directory is unavailable or unsafe.');
  if(apply&&(rs.uid!==1000||ps.uid!==1000))fail('Media directories are not owned by UID 1000.');
  await readdir(pd);return {root:base,rootOwner:rs.uid,photosOwner:ps.uid,photosMode:(ps.mode&0o777).toString(8)};
}
async function mediaPreflight(root,profiles,files,batchCount){
  let found=0;
  if(batchCount===0)for(const p of profiles){
    const dir=path.join(path.resolve(root),'photos',p.user.id);
    if(await lstat(dir).catch(e=>e.code==='ENOENT'?null:Promise.reject(e)))fail('A target media directory exists without batch database records.');
  }
  for(const f of files){
    const dest=storagePath(root,f.storageKey),s=await lstat(dest).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
    if(s){found++;if(batchCount===0||sha256(await readFile(dest))!==f.hash||s.uid!==1000||(s.mode&0o777)!==0o640)fail('Existing deterministic file is unexpected or differs; refusing adoption/overwrite.');}
  }
  if(batchCount===0&&found)fail('Media files exist without batch records.');
  if(batchCount===TOTAL&&found!==PHOTO_COUNT)fail('Completed batch is missing stored photos.');
  return found;
}
async function insertMany(c,table,columns,rows){
  if(!rows.length)return;const params=[],values=rows.map(row=>'('+columns.map(col=>{params.push(row[col]);return '$'+params.length;}).join(',')+')').join(',');
  await c.query('INSERT INTO "'+table+'" ('+columns.map(x=>'"'+x+'"').join(',')+') VALUES '+values,params);
}
async function writeMedia(root,files){
  const madeFiles=[],madeDirs=[],seen=new Set();
  try{
    for(const f of files){
      const dest=storagePath(root,f.storageKey),dir=path.dirname(dest);
      if(!seen.has(dir)){await mkdir(dir,{mode:0o750});madeDirs.push(dir);seen.add(dir);}
      const ds=await lstat(dir);if(!ds.isDirectory()||ds.isSymbolicLink()||ds.uid!==1000||(ds.mode&0o027)!==0)fail('New media directory has unsafe ownership or permissions.');
      await writeFile(dest,f.bytes,{flag:'wx',mode:0o600});madeFiles.push(dest);await chmod(dest,0o640);
      const s=await stat(dest);if(s.uid!==1000||s.size!==f.bytes.length||sha256(await readFile(dest))!==f.hash)fail('Copied photo failed verification.');
    }
    return {madeFiles,madeDirs};
  }catch(e){await Promise.all(madeFiles.map(p=>rm(p,{force:true}).catch(()=>{})));await Promise.all(madeDirs.reverse().map(p=>rmdir(p).catch(()=>{})));throw e;}
}
async function cleanCreated(made){
  await Promise.all(made.madeFiles.map(p=>rm(p,{force:true}).catch(()=>{})));
  await Promise.all([...made.madeDirs].reverse().map(p=>rmdir(p).catch(()=>{})));
}
async function verifyStored(root,files){
  for(const f of files){const b=await readFile(storagePath(root,f.storageKey));if(b.length!==f.bytes.length||sha256(b)!==f.hash)fail('Production media hash verification failed.');}
}
async function assertComplete(c,profiles,files,root){
  const rows=await getBatchRows(c);if(rows.rowCount!==70)fail('Existing target batch is partial; refusing to repair.');
  const expected=new Map(profiles.map(p=>[p.user.id,p]));
  for(const r of rows.rows){
    const p=expected.get(r.id),dob=r.dateOfBirth instanceof Date?r.dateOfBirth.toISOString().slice(0,10):String(r.dateOfBirth).slice(0,10);
    if(!p||r.isSynthetic!==true||r.syntheticBatchId!==BATCH||r.syntheticRefId!==p.ref||r.fullName!==p.user.fullName||r.email!==p.user.email||r.mobileNumber!==p.user.mobileNumber||dob!==p.user.dateOfBirth||r.passwordHash!==null||r.emailVerified!==false||r.mobileVerified!==false||r.accountStatus!=='ACTIVE')fail('Existing synthetic identity differs from non-loginable manifest identity.');
  }
  assertBatchCounts(await batchCounts(c,profiles),profiles);await verifyStored(root,files);
  const ids=profiles.map(p=>p.user.id),expectedProfiles=new Map(profiles.map(p=>[p.user.id,p]));
  const profileRows=await c.query('SELECT "userId","displayName","genderIdentity","bio","selectedPrompt","promptAnswer","completedAt" FROM "Profile" WHERE "userId"=ANY($1::uuid[])',[ids]);
  if(profileRows.rowCount!==70)fail('Profile row count does not match batch.');
  for(const row of profileRows.rows){const p=expectedProfiles.get(row.userId);if(!p||row.displayName!==p.profile.displayName||row.genderIdentity!==p.profile.genderIdentity||row.bio!==p.profile.bio||row.selectedPrompt!==p.profile.selectedPrompt||row.promptAnswer!==p.profile.promptAnswer||!row.completedAt)fail('Stored profile fields differ from active manifest.');}
  for(const [table,field] of [['ProfileMeetingPreference','interestedIn'],['ProfileLanguage','languages'],['ProfileInterest','interests'],['ProfileLifestyle','lifestyles'],['ProfileValue','values'],['ProfileConversationStyle','conversationStyles']]){
    const rows=await c.query('SELECT "userId","value" FROM "'+table+'" WHERE "userId"=ANY($1::uuid[])',[ids]);
    const expected=new Set(profiles.flatMap(p=>p.profile[field].map(v=>p.user.id+'|'+v)));
    if(rows.rowCount!==expected.size||rows.rows.some(r=>!expected.delete(r.userId+'|'+r.value))||expected.size)fail('Stored '+field+' values differ from active manifest.');
  }
  const intentRows=await c.query('SELECT "userId","intent" FROM "DatingIntentSelection" WHERE "userId"=ANY($1::uuid[])',[ids]);
  const expectedIntents=new Set(profiles.map(p=>p.user.id+'|'+p.discovery.intent));
  if(intentRows.rowCount!==70||intentRows.rows.some(r=>!expectedIntents.delete(r.userId+'|'+r.intent))||expectedIntents.size)fail('Stored dating intents differ from active manifest.');
  const modeRows=await c.query('SELECT "userId","mode" FROM "DiscoveryModeSelection" WHERE "userId"=ANY($1::uuid[])',[ids]);
  if(modeRows.rowCount!==70||modeRows.rows.some(r=>r.mode!=='algorithmic'))fail('Stored discovery modes differ from active manifest.');
  for(const [table,radiusKey] of [['ProfileGeoLocation','nearbyRadiusKm'],['DiscoverySearchPreference','searchRadiusKm']]){
    const rows=await c.query('SELECT "userId",ST_X("location"::geometry) lon,ST_Y("location"::geometry) lat,"areaLabel","radiusKm" FROM "'+table+'" WHERE "userId"=ANY($1::uuid[])',[ids]);
    if(rows.rowCount!==70)fail('Stored geography count differs from active manifest.');
    for(const row of rows.rows){const p=expectedProfiles.get(row.userId),label=p.location.neighborhood+', '+p.location.city;if(!p||Math.abs(Number(row.lon)-p.location.longitude)>0.000001||Math.abs(Number(row.lat)-p.location.latitude)>0.000001||row.areaLabel!==label||row.radiusKm!==p.discovery[radiusKey])fail('Stored coordinates or radius differ from active manifest.');}
  }
  const intentCounts=await c.query('SELECT "intent",count(*)::int count FROM "DatingIntentSelection" WHERE "userId"=ANY($1::uuid[]) GROUP BY "intent"',[ids]);
  const observed=Object.fromEntries(intentCounts.rows.map(r=>[r.intent,r.count]));
  for(const [intent,count] of Object.entries({casual:20,flirting:20,exploring:20,serious:10,marriage:0}))if((observed[intent]||0)!==count)fail('Stored intent distribution differs from manifest.');
  const eligible=await c.query('SELECT count(*)::int count FROM "User" u JOIN "Profile" p ON p."userId"=u."id" WHERE u."id"=ANY($1::uuid[]) AND u."isSynthetic"=true AND u."syntheticBatchId"=$2 AND u."accountStatus"=\'ACTIVE\' AND u."dateOfBirth"<=CURRENT_DATE-INTERVAL \'18 years\' AND p."completedAt" IS NOT NULL AND EXISTS(SELECT 1 FROM "HumanVerification" hv WHERE hv."userId"=u."id" AND hv."provider"=\'synthetic-fixture-v1\' AND hv."status"=\'VERIFIED\' AND hv."mediaProcessingStatus"=\'READY\') AND EXISTS(SELECT 1 FROM "ProfilePhoto" pp JOIN "MediaAsset" ma ON ma."id"=pp."assetId" WHERE pp."userId"=u."id" AND ma."type"=\'PROFILE_PHOTO\' AND ma."processingStatus"=\'READY\') AND NOT EXISTS(SELECT 1 FROM "ProfilePrivacySetting" ps WHERE ps."userId"=u."id" AND ps."undiscoverableEnabled"=true)',[ids,BATCH]);
  if(eligible.rows[0].count!==70)fail('Not every imported synthetic profile meets existing discovery eligibility gates.');
  for(const f of files){
    const q=await c.query('SELECT pp."id",pp."isMain",pp."position",ma."id" asset_id,ma."storageKey",ma."format",ma."mimeType",ma."storedSizeBytes",ma."processingStatus" FROM "ProfilePhoto" pp JOIN "MediaAsset" ma ON ma."id"=pp."assetId" WHERE pp."userId"=$1::uuid AND pp."position"=$2',[f.profile.user.id,f.photo.position]);
    if(q.rowCount!==1||q.rows[0].id!==f.profilePhotoId||q.rows[0].asset_id!==f.assetId||q.rows[0].storageKey!==f.storageKey||q.rows[0].format!=='jpeg'||q.rows[0].mimeType!=='image/jpeg'||q.rows[0].processingStatus!=='READY'||q.rows[0].isMain!==f.photo.isMain||Number(q.rows[0].storedSizeBytes)!==f.bytes.length)fail('Existing photo association differs from manifest.');
  }
}
async function main(){
  const args=parseArgs(),doc=JSON.parse(await readFile(args.manifest,'utf8')),normalized=normalizeManifest(doc);
  const profiles=normalized.profiles,counts=normalized.counts,files=await loadPhotos(profiles,args.photosRoot);
  if(process.env.CHOCOLATE_IMPORT_TARGET!=='production'||process.env.CHOCOLATE_PRODUCTION_CONFIRMATION!==CONFIRMATION)fail('Pinned production target confirmation is missing.');
  const raw=process.env.DATABASE_URL;if(!raw)fail('Production database URL is unavailable.');
  const url=new URL(raw),database=decodeURIComponent(url.pathname.replace(/^\//,''));
  if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!==PRODUCTION_HOST||database!==PRODUCTION_DATABASE)fail('Database target differs from pinned production database.');
  if(args.apply&&process.getuid?.()!==1000)fail('Apply must run as backend media owner UID 1000.');
  const ca=await readFile('/app/ca.pem');url.searchParams.delete('sslmode');url.searchParams.delete('ssl');
  await allowlistCheck();
  const pool=new Pool({connectionString:url.toString(),ssl:{ca,rejectUnauthorized:true},max:1,application_name:BATCH+'-importer'});
  let c,transaction=false,commitAttempted=false,made={madeFiles:[],madeDirs:[]};
  try{
    c=await pool.connect();if(!args.apply){await c.query('BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ');transaction=true;}
    await verifySchema(c);
    const db=await c.query('SELECT current_database() name');if(db.rows[0].name!==PRODUCTION_DATABASE)fail('Connected database is not the pinned production database.');
    const mediaRoot=process.env.MEDIA_STORAGE_ROOT||'/srv/chocolate-media',storage=await checkStorage(mediaRoot,args.apply),base=await baselines(c);
    const old=await c.query('SELECT count(*)::int users,count(DISTINCT "syntheticRefId")::int refs FROM "User" WHERE "isSynthetic"=true AND "syntheticBatchId"=$1',[OLD_BATCH]);
    if(old.rows[0].users!==50||old.rows[0].refs!==50||base.oldProfiles!==50||base.oldPhotos!==100)fail('Original choc50-v1 batch is not exactly 50 profiles and 100 photos.');
    const collisions=await identityCollisions(c,profiles),existing=await getBatchRows(c);
    if(existing.rowCount!==0&&existing.rowCount!==TOTAL)fail('A partial target batch exists; importer will not repair/overwrite.');
    if(existing.rowCount===0&&collisions.length)fail('A target user/contact/reference collision exists.');
    const relationState=await batchCounts(c,profiles);
    if(existing.rowCount===0&&Object.values(relationState).some(value=>value!==0))fail('Related target rows exist without target user records.');
    if(existing.rowCount===0)await assertAssetNoCollisions(c,profiles,files);
    const existingFiles=await mediaPreflight(mediaRoot,profiles,files,existing.rowCount);
    const quota=await c.query('SELECT "id","maxBytes","usedBytes","reservedBytes" FROM "MediaStorageQuota"');
    if(quota.rowCount!==1)fail('Media quota is not initialized exactly once.');
    const mediaBytes=files.reduce((n,f)=>n+BigInt(f.bytes.length),0n),q=quota.rows[0];
    if(existing.rowCount===0&&BigInt(q.usedBytes)+BigInt(q.reservedBytes)+mediaBytes>BigInt(q.maxBytes))fail('Remaining media quota is below required bytes.');
    if(existing.rowCount===TOTAL)await assertComplete(c,profiles,files,mediaRoot);
    const report={
      mode:args.apply?'production-apply':'production-dry-run',database:db.rows[0].name,batch:BATCH,
      profiles:70,photos:140,gender:counts.gender,intents:counts.intent,cities:counts.city,
      proposedWrites:existing.rowCount===70?{profiles:0,photos:0}:{users:70,profiles:70,compatibilityRows:dimensions(profiles),intents:70,discoveryModes:70,locations:70,searchPreferences:70,photoAssets:140,profilePhotoAssociations:140,syntheticEligibilityFixtures:70,verificationSessions:70,reactions:0,matches:0,notifications:0,subscriptionsOrPayments:0,mediaBytes:mediaBytes.toString()},
      existingTargetBatchUsers:existing.rowCount,existingChoc50Profiles:old.rows[0].users,identityCollisions:collisions.length,existingDeterministicMediaFiles:existingFiles,
      mediaStorage:{root:storage.root,rootOwner:storage.rootOwner,photosOwner:storage.photosOwner,photosMode:storage.photosMode},
      allowlist:'running backend bundle contains only the approved viewer',schema:'required tables and synthetic marker migration present; no migration run',
      genuineFingerprintCaptured:true,originalChoc50FingerprintCaptured:true,idempotency:existing.rowCount===70?'complete exact match; no-op':'new batch insert-only transaction',
      writes:args.apply?'transaction pending':'none',
    };
    if(!args.apply){await c.query('ROLLBACK');transaction=false;c.release();c=null;console.log(JSON.stringify(report,null,2));return;}
    await c.query('BEGIN');transaction=true;await c.query('SET LOCAL lock_timeout = \'10s\'');await c.query('SET LOCAL statement_timeout = \'180s\'');
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[BATCH+':import']);
    const locked=await getBatchRows(c);
    if(locked.rowCount===70){await assertComplete(c,profiles,files,mediaRoot);await c.query('ROLLBACK');transaction=false;console.log(JSON.stringify({...report,result:'already-imported-no-changes'},null,2));return;}
    if(locked.rowCount!==0||(await identityCollisions(c,profiles)).length)fail('Batch/collision changed after dry-run; stopping without overwrite.');
    await assertAssetNoCollisions(c,profiles,files);
    const before=await baselines(c);
    if(before.genuine!==base.genuine||before.old!==base.old||before.oldProfiles!==50||before.oldPhotos!==100)fail('Genuine or original synthetic baseline changed after dry-run.');
    const qlock=await c.query('SELECT "id","maxBytes","usedBytes","reservedBytes" FROM "MediaStorageQuota" FOR UPDATE');
    if(qlock.rowCount!==1)fail('Media quota row changed unexpectedly.');
    const added=files.reduce((n,f)=>n+BigInt(f.bytes.length),0n),lockedQuota=qlock.rows[0];
    if(BigInt(lockedQuota.usedBytes)+BigInt(lockedQuota.reservedBytes)+added>BigInt(lockedQuota.maxBytes))fail('Media quota changed below required amount.');
    made=await writeMedia(mediaRoot,files);const now=new Date();
    const users=profiles.map(p=>({id:p.user.id,fullName:p.user.fullName,email:p.user.email,mobileNumber:p.user.mobileNumber,dateOfBirth:p.user.dateOfBirth,passwordHash:null,tokenVersion:0,emailVerified:false,mobileVerified:false,googleSubject:null,is18PlusDeclared:true,ageDeclarationAt:now,accountStatus:'ACTIVE',isSynthetic:true,syntheticBatchId:BATCH,syntheticRefId:p.ref,deletionRequestedAt:null,deletionScheduledAt:null,createdAt:now,updatedAt:now}));
    await insertMany(c,'User',['id','fullName','email','mobileNumber','dateOfBirth','passwordHash','tokenVersion','emailVerified','mobileVerified','googleSubject','is18PlusDeclared','ageDeclarationAt','accountStatus','isSynthetic','syntheticBatchId','syntheticRefId','deletionRequestedAt','deletionScheduledAt','createdAt','updatedAt'],users);
    await insertMany(c,'Profile',['userId','displayName','genderIdentity','bio','selectedPrompt','promptAnswer','completedAt','createdAt','updatedAt'],profiles.map(p=>({userId:p.user.id,displayName:p.profile.displayName,genderIdentity:p.profile.genderIdentity,bio:p.profile.bio,selectedPrompt:p.profile.selectedPrompt,promptAnswer:p.profile.promptAnswer,completedAt:now,createdAt:now,updatedAt:now})));
    const dim=async(table,pick)=>insertMany(c,table,['userId','value'],profiles.flatMap(p=>pick(p).map(value=>({userId:p.user.id,value}))));
    await dim('ProfileMeetingPreference',p=>p.profile.interestedIn);await dim('ProfileLanguage',p=>p.profile.languages);await dim('ProfileInterest',p=>p.profile.interests);await dim('ProfileLifestyle',p=>p.profile.lifestyles);await dim('ProfileValue',p=>p.profile.values);await dim('ProfileConversationStyle',p=>p.profile.conversationStyles);
    await insertMany(c,'DatingIntentSelection',['userId','intent','createdAt','updatedAt'],profiles.map(p=>({userId:p.user.id,intent:p.discovery.intent,createdAt:now,updatedAt:now})));
    await insertMany(c,'DiscoveryModeSelection',['userId','mode','createdAt','updatedAt'],profiles.map(p=>({userId:p.user.id,mode:p.discovery.mode,createdAt:now,updatedAt:now})));
    for(const [table,isSearch] of [['ProfileGeoLocation',false],['DiscoverySearchPreference',true]]){
      const params=[],tuples=profiles.map(p=>{params.push(p.user.id,p.location.longitude,p.location.latitude,p.location.neighborhood+', '+p.location.city,isSearch?p.discovery.searchRadiusKm:p.discovery.nearbyRadiusKm,now);const n=params.length;return '($'+(n-5)+'::uuid,ST_SetSRID(ST_MakePoint($'+(n-4)+',$'+(n-3)+'),4326)::geography,$'+(n-2)+',$'+(n-1)+',$'+n+')';}).join(',');
      await c.query('INSERT INTO "'+table+'" ("userId","location","areaLabel","radiusKm","updatedAt") VALUES '+tuples,params);
    }
    const photoAssets=files.map(f=>({id:f.assetId,userId:f.profile.user.id,type:'PROFILE_PHOTO',processingStatus:'READY',processingSlotAcquired:false,reservationId:null,thumbnailStorageKey:null,storageKey:f.storageKey,originalSizeBytes:BigInt(f.bytes.length),storedSizeBytes:BigInt(f.bytes.length),mimeType:'image/jpeg',format:'jpeg',width:512,height:512,durationSeconds:null,uploadedAt:now,createdAt:now,updatedAt:now}));
    const fixtureAssets=profiles.map(p=>({id:deterministicUuid(p.ref+':verification-asset'),userId:p.user.id,type:'AGE_INTERVIEW_VIDEO',processingStatus:'READY',processingSlotAcquired:false,reservationId:null,thumbnailStorageKey:null,storageKey:'age-interviews/'+p.user.id+'/'+deterministicUuid(p.ref+':verification-asset')+'.mp4',originalSizeBytes:0n,storedSizeBytes:0n,mimeType:'video/mp4',format:'mp4',width:640,height:360,durationSeconds:1,uploadedAt:now,createdAt:now,updatedAt:now}));
    const assetCols=['id','userId','type','processingStatus','processingSlotAcquired','reservationId','thumbnailStorageKey','storageKey','originalSizeBytes','storedSizeBytes','mimeType','format','width','height','durationSeconds','uploadedAt','createdAt','updatedAt'];
    await insertMany(c,'MediaAsset',assetCols,[...photoAssets,...fixtureAssets]);
    await insertMany(c,'ProfilePhoto',['id','userId','assetId','position','isMain','createdAt'],files.map(f=>({id:f.profilePhotoId,userId:f.profile.user.id,assetId:f.assetId,position:f.photo.position,isMain:f.photo.isMain,createdAt:now})));
    const sessions=profiles.map(p=>({id:deterministicUuid(p.ref+':verification-session'),userId:p.user.id,challengeTokenHash:sha256(BATCH+':session:'+p.ref),challengeInstructions:{fixture:true,fixtureType:'discovery-eligibility',batchId:BATCH,realEvidence:false},status:'CONSUMED',issuedAt:now,expiresAt:now,consumedAt:now,mediaAssetId:deterministicUuid(p.ref+':verification-asset'),createdAt:now}));
    await insertMany(c,'VerificationSession',['id','userId','challengeTokenHash','challengeInstructions','status','issuedAt','expiresAt','consumedAt','mediaAssetId','createdAt'],sessions);
    await insertMany(c,'HumanVerification',['id','userId','mediaAssetId','mediaAssetType','mediaProcessingStatus','sessionId','status','provider','contentSha256','checks','reviewerUserId','reviewedAt','decisionReason','createdAt','updatedAt'],profiles.map((p,i)=>({id:deterministicUuid(p.ref+':verification'),userId:p.user.id,mediaAssetId:sessions[i].mediaAssetId,mediaAssetType:'AGE_INTERVIEW_VIDEO',mediaProcessingStatus:'READY',sessionId:sessions[i].id,status:'VERIFIED',provider:'synthetic-fixture-v1',contentSha256:sha256(BATCH+':fixture:'+p.ref),checks:{fixture:true,fixtureType:'discovery-eligibility',batchId:BATCH,realEvidence:false,humanReviewed:false},reviewerUserId:null,reviewedAt:null,decisionReason:'Explicit synthetic eligibility fixture; no real verification evidence or provider was used.',createdAt:now,updatedAt:now})));
    await c.query('UPDATE "MediaStorageQuota" SET "usedBytes"="usedBytes"+$1 WHERE "id"=$2',[added.toString(),lockedQuota.id]);
    await assertComplete(c,profiles,files,mediaRoot);
    const finalCounts=await batchCounts(c,profiles);
    const after=await baselines(c);
    if(after.genuine!==before.genuine||after.old!==before.old||after.oldProfiles!==50||after.oldPhotos!==100)fail('Genuine accounts/original 50 changed; rolling back.');
    commitAttempted=true;await c.query('COMMIT');transaction=false;
    console.log(JSON.stringify({...report,mode:'production-apply',result:'imported',verifiedProfiles:finalCounts.profiles,verifiedPortraitAssociations:finalCounts.photos,mediaBytesAdded:added.toString(),genuineFingerprintPreserved:true,originalChoc50ProfilesPreserved:after.oldProfiles,originalChoc50PhotosPreserved:after.oldPhotos},null,2));
  }catch(e){if(c&&transaction)await c.query('ROLLBACK').catch(()=>{});if(made.madeFiles.length&&!commitAttempted)await cleanCreated(made);throw e;}
  finally{c?.release();await pool.end();}
}
main().catch(e=>{console.error(JSON.stringify({result:'stopped',reason:e instanceof Error?e.message:'unknown validation/database error'}));process.exitCode=1;});

