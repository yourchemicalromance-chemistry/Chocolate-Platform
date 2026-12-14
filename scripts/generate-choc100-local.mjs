#!/usr/bin/env node

import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  callModel,
  inspectImage,
  loadCloudflareEnv,
  promptForFirst,
  promptForReference,
  resizeImageForReference,
  writeImageExclusive,
  MODEL,
  OUTPUT_SIZE,
  REFERENCE_SIZE,
} from './cloudflare-flux2-klein-test.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BATCH = 'choc100-v1-20261206';
const PROFILE_COUNT = 100;
const PHOTO_COUNT = PROFILE_COUNT * 2;
const DAILY_LIMIT = 10_000;
const BASELINE_NEURONS = 0; // Dashboard baseline confirmed by the user before this run.
const OUTPUT_NEURONS = 26.05;
const INPUT_NEURONS = 5.37;
const EXPECTED_BATCH_NEURONS = PROFILE_COUNT * (2 * OUTPUT_NEURONS + INPUT_NEURONS);
const UTC_DATE = new Date().toISOString().slice(0, 10);
const MANIFEST_PATH = path.join(ROOT, `profiles-${BATCH}.json`);
const OUTPUT_DIR = path.join(ROOT, 'output', `cloudflare-flux-${BATCH}`);
const PROGRESS_PATH = path.join(OUTPUT_DIR, 'generation-progress.json');
const SUPPORTED_INTENTS = ['casual', 'flirting', 'exploring', 'serious', 'marriage'];
const SUPPORTED_MODES = ['algorithmic', 'browse', 'kismat'];
const GENDERS = ['Man', 'Woman'];
const INTERESTS = ['Music', 'Travel', 'Fitness', 'Food', 'Movies', 'Books', 'Art', 'Gaming', 'Nature', 'Technology', 'Pets', 'Spirituality'];
const LIFESTYLES = ['Active', 'Relaxed', 'Social', 'Homebody', 'Adventurous', 'Balanced', 'Career-focused'];
const VALUES = ['Honesty', 'Emotional connection', 'Humour', 'Ambition', 'Family', 'Kindness', 'Stability', 'Adventure', 'Intellectual chemistry', 'Affection'];
const CONVERSATION_STYLES = ['Deep conversations', 'Playful banter', 'Spontaneous chats', 'Meaningful topics', 'Light and fun', 'A bit of everything'];
const LANGUAGES = ['English', 'Hindi', 'Bengali', 'Tamil', 'Telugu', 'Marathi', 'Gujarati', 'Kannada', 'Urdu', 'Other'];
const PROMPTS = ['A little thing that makes me happy...', 'My ideal weekend looks like...', "Something I'd love to share with someone..."];
const WOMEN_FIRST = ['Aanya', 'Aditi', 'Anika', 'Ananya', 'Avani', 'Diya', 'Ira', 'Ishita', 'Kavya', 'Meera', 'Mira', 'Naina', 'Navya', 'Rhea', 'Saanvi', 'Sara', 'Tara', 'Veda', 'Zoya', 'Myra', 'Kiara', 'Leela', 'Nisha', 'Pooja', 'Ritu', 'Sana', 'Tanvi', 'Yamini'];
const MEN_FIRST = ['Aarav', 'Aditya', 'Arjun', 'Dev', 'Ishaan', 'Kabir', 'Karan', 'Neil', 'Rohan', 'Samar', 'Vihaan', 'Ayaan', 'Dhruv', 'Farhan', 'Harsh', 'Kunal', 'Manav', 'Nikhil', 'Rehan', 'Rishi', 'Shaurya', 'Varun'];
const SURNAMES = ['Mehta', 'Kapoor', 'Iyer', 'Shah', 'Rao', 'Malhotra', 'Banerjee', 'Nair', 'Kulkarni', 'Bose', 'Sethi', 'Menon', 'Desai', 'Chatterjee', 'Khanna', 'Joshi', 'Pillai', 'Saxena', 'Mukherjee', 'Bhat'];
const BIOS_A = [
  'I save little recommendations from friends and try one every weekend.',
  'My ideal plans have good conversation, a walk, and time to notice the city.',
  'I like learning how people see the world, especially over a long meal.',
  'Most weeks include a new recipe, a playlist, and a call home.',
  'I am happiest around curious people who can laugh at themselves.',
  'I collect bookshop suggestions and keep meaning to visit them all.',
  'A calm morning and an unhurried evening are my kind of balance.',
  'I enjoy making plans, but leave a little room for a spontaneous detour.',
  'I am usually looking for a good story, on a page or across a table.',
  'The best conversations make an ordinary afternoon feel memorable.',
  'I have a soft spot for old markets and the stories behind familiar places.',
  'I like meeting people who care about something and can explain why.',
  'I keep a small list of places to revisit with the right company.',
  'I enjoy a full calendar, then protect one slow evening for myself.',
  'My favourite plans leave time for a detour and a second cup of chai.',
  'I learn best by trying things, asking questions, and laughing at the first attempt.',
  'I appreciate people who are warm, grounded, and comfortable being themselves.',
  'I like noticing the small details that make a place feel like home.',
  'I am happiest sharing a meal with people who make everyone feel included.',
  'I enjoy finding the common thread between two very different points of view.',
  'I have a practical streak and a weakness for beautifully made things.',
  'I value a good sense of humour as much as a good sense of direction.',
  'I try to make room for friendships, family, and whatever I am curious about next.',
  'I enjoy the city most when I am exploring it at walking pace.',
];
const BIOS_B = [
  'Lately I have been exploring regional cooking and small neighbourhood cafes.',
  'I make time for live music, long walks, and the occasional museum afternoon.',
  'I am slowly getting better at photography and always welcome local tips.',
  'I like weekend trains, unfamiliar streets, and finding a place to eat nearby.',
  'My friends know me as the person who brings snacks and remembers details.',
  'I enjoy badminton, thoughtful films, and taking the scenic route back.',
  'I like building things, fixing little problems, and sharing what I learn.',
  'I try to keep a beginner’s mind, whether I am dancing or trying a new dish.',
  'I value steady kindness, clear communication, and a sense of humour.',
  'I am happiest when work has purpose and free time has no rush.',
  'Recently I have been trying recipes from home cooks I meet while travelling.',
  'A relaxed evening might mean a neighbourhood walk and picking up something sweet.',
  'I enjoy learning new skills, even when I am only average at them at first.',
  'I keep up with a few favourite artists and love hearing what others listen to.',
  'I like making useful plans and leaving the rest open to surprise.',
  'I am drawn to good design, honest conversation, and places with a little character.',
  'My weekends often include family, a favourite sport, or a new corner of town.',
  'I enjoy sharing recommendations and hearing which ones people actually liked.',
  'I am a fan of small celebrations and showing up for the people I care about.',
  'I like a thoughtful debate, provided we can still agree on what to order.',
  'I have been finding more time for movement, fresh air, and proper sleep.',
  'A good playlist can improve a commute, a dinner, and most chores.',
  'I like learning about local history and the people who shaped a neighbourhood.',
  'I care about doing meaningful work and keeping perspective outside it.',
  'My favourite places are welcoming, unpretentious, and easy to return to.',
];
const PROMPT_ANSWERS = [
  'finding a quiet cafe, then walking home by a different street', 'a good playlist, warm parathas, and an unhurried morning',
  'sending a friend a place they would love and going together', 'getting the family group chat to agree on dinner',
  'a sunset from the terrace after a very ordinary day', 'trying a new recipe and having someone honest taste it',
  'the first cool evening after a long Delhi summer', 'a bookshop detour that turns into a chai stop',
  'a long call with someone who knows all my old stories', 'a shared joke that survives the whole week',
  'a park walk before the city gets busy', 'discovering that a new friend likes the same old songs',
  'a train window seat and a snack packed from home', 'watching the rain arrive with nowhere urgent to be',
  'a family recipe that tastes better when someone else helps', 'getting lost in a museum and forgetting to check the time',
  'a thoughtful message at exactly the right moment', 'a Sunday lunch that stretches into the evening',
  'learning a small skill from somebody patient', 'a plan that leaves room for one unexpected stop',
  'laughing together over a film neither of us expected to like', 'finding a neighbourhood bakery worth revisiting',
  'having a proper conversation without looking at the clock', 'a friend remembering the tiny detail I mentioned once',
  'choosing the scenic route and having no regrets',
];
const CITY_AREAS = {
  Delhi: [
    ['Hauz Khas', 28.5494, 77.2001], ['Dwarka', 28.5921, 77.0460], ['Lajpat Nagar', 28.5677, 77.2433],
    ['Rohini', 28.7495, 77.0565], ['Saket', 28.5245, 77.2066], ['Karol Bagh', 28.6514, 77.1907],
    ['Vasant Kunj', 28.5207, 77.1588], ['Janakpuri', 28.6219, 77.0878], ['Pitampura', 28.7033, 77.1322],
    ['Shahdara', 28.6734, 77.2891],
  ],
  Ghaziabad: [
    ['Indirapuram', 28.6414, 77.3697], ['Vaishali', 28.6488, 77.3391], ['Raj Nagar', 28.7010, 77.4350],
    ['Crossings Republik', 28.6263, 77.4378], ['Kaushambi', 28.6455, 77.3242], ['Vasundhara', 28.6633, 77.3660],
    ['Kavi Nagar', 28.6723, 77.4385], ['Nehru Nagar', 28.6698, 77.4330], ['Siddharth Vihar', 28.6281, 77.4140],
    ['Sanjay Nagar', 28.6930, 77.4670],
  ],
  Noida: [
    ['Sector 18', 28.5708, 77.3261], ['Sector 27', 28.5733, 77.3330], ['Sector 50', 28.5700, 77.3630],
    ['Sector 62', 28.6270, 77.3710], ['Sector 76', 28.5690, 77.3760], ['Sector 104', 28.5350, 77.3660],
    ['Sector 137', 28.5066, 77.4075], ['Sector 150', 28.4240, 77.5350], ['Sector 78', 28.5650, 77.3860],
    ['Sector 93A', 28.5240, 77.3770],
  ],
};
const INTENT_LABELS = {
  casual: 'Casual Dating',
  flirting: 'Flirting',
  exploring: 'Exploring',
  serious: 'Serious Seekers',
  marriage: 'Marriage',
};

function assert(condition, message) { if (!condition) throw new Error(message); }
function hash(value) { return createHash('sha256').update(value).digest('hex'); }
function uuid(key) {
  const bytes = createHash('sha256').update(`${BATCH}:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function rngFor(index, salt) {
  let state = (index + 1) * 0x9e3779b1 ^ salt;
  return () => {
    state = Math.imul(state ^ (state >>> 16), 0x21f0aaad);
    state = Math.imul(state ^ (state >>> 15), 0x735a2d97);
    state ^= state >>> 15;
    return (state >>> 0) / 4294967296;
  };
}
function sampleDistinct(items, count, random) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  return shuffled.slice(0, count);
}
function currentAge(dob) {
  const [year, month, day] = dob.split('-').map(Number);
  const now = new Date(`${UTC_DATE}T00:00:00Z`);
  let age = now.getUTCFullYear() - year;
  if (now.getUTCMonth() + 1 < month || (now.getUTCMonth() + 1 === month && now.getUTCDate() < day)) age -= 1;
  return age;
}
function buildProfile(index) {
  const intentIndex = Math.floor(index / 20);
  const withinIntent = index % 20;
  const gender = withinIntent < 10 ? 'Man' : 'Woman';
  const city = withinIntent < 4 || (withinIntent >= 10 && withinIntent < 14)
    ? 'Delhi'
    : withinIntent < 8 || (withinIntent >= 14 && withinIntent < 18) ? 'Ghaziabad' : 'Noida';
  const genderIndex = index % 20 + Math.floor(index / 20) * 10;
  const firstNames = gender === 'Man' ? MEN_FIRST : WOMEN_FIRST;
  const first = firstNames[genderIndex % firstNames.length];
  const surname = SURNAMES[Math.floor(genderIndex / firstNames.length) % SURNAMES.length];
  const areaIndex = (index * 7 + intentIndex * 3) % CITY_AREAS[city].length;
  const [neighborhood, centerLat, centerLon] = CITY_AREAS[city][areaIndex];
  const offsetLat = (((index * 37) % 7) - 3) * 0.00018;
  const offsetLon = (((index * 61) % 7) - 3) * 0.00018;
  const ageTarget = 21 + ((index * 11) % 20);
  const birthMonth = (index * 7) % 12;
  const birthDay = 1 + ((index * 13) % 27);
  const dateOfBirth = new Date(Date.UTC(new Date(`${UTC_DATE}T00:00:00Z`).getUTCFullYear() - ageTarget, birthMonth, birthDay)).toISOString().slice(0, 10);
  const age = currentAge(dateOfBirth);
  const random = rngFor(index, 0xc1002026);
  const interests = sampleDistinct(INTERESTS, 3, random);
  const lifestyles = sampleDistinct(LIFESTYLES, 2 + (index % 2), random);
  const values = sampleDistinct(VALUES, 3, random);
  const conversationStyles = sampleDistinct(CONVERSATION_STYLES, 2 + (index % 2), random);
  const languageCount = 2 + (index % 3 === 0 ? 2 : index % 3 === 1 ? 1 : 0);
  const languages = sampleDistinct(LANGUAGES, languageCount, random);
  const promptAnswer = PROMPT_ANSWERS[(index * 7 + 3) % PROMPT_ANSWERS.length];
  const bio = `${BIOS_A[index % BIOS_A.length]} ${BIOS_B[Math.floor(index / BIOS_A.length) % BIOS_B.length]} One small joy is ${promptAnswer}.`;
  const refNumber = String(index + 1).padStart(3, '0');
  const syntheticRefId = `${BATCH}-${refNumber}`;
  const userId = uuid(`user:${syntheticRefId}`);
  const photoItems = [1, 2].map((slot) => ({
    slot,
    position: slot - 1,
    isMain: slot === 1,
    filename: `${syntheticRefId}__photo-0${slot}.jpg`,
    relativePath: path.posix.join('output', `cloudflare-flux-${BATCH}`, `${syntheticRefId}__photo-0${slot}.jpg`),
    status: 'pending-generation',
  }));
  return {
    syntheticRefId,
    syntheticBatchId: BATCH,
    userId,
    profile: {
      userId,
      displayName: `${first} ${surname}`,
      genderIdentity: gender,
      age,
      dateOfBirth,
      interestedIn: [gender === 'Man' ? 'Women' : 'Men'],
      bio,
      selectedPrompt: PROMPTS[index % PROMPTS.length],
      promptAnswer,
      interests,
      lifestyles,
      values,
      conversationStyles,
      languages,
      completedAt: null,
    },
    discovery: {
      intent: SUPPORTED_INTENTS[intentIndex],
      intentLabel: INTENT_LABELS[SUPPORTED_INTENTS[intentIndex]],
      mode: 'algorithmic',
      nearbyRadiusKm: [10, 25, 50, 100][index % 4],
      searchRadiusKm: [5, 10, 25, 50, 100][index % 5],
      discoverable: true,
    },
    location: {
      country: 'India',
      city,
      neighborhood,
      latitude: Number((centerLat + offsetLat).toFixed(6)),
      longitude: Number((centerLon + offsetLon).toFixed(6)),
    },
    photos: { status: 'pending-generation', items: photoItems },
  };
}

function validateManifest(manifest) {
  assert(manifest?.syntheticBatchId === BATCH, 'manifest batch id mismatch.');
  assert(manifest?.profiles?.length === PROFILE_COUNT, 'manifest must contain exactly 100 profiles.');
  const ids = new Set(); const refs = new Set(); const names = new Set(); const signatures = new Set();
  const counts = { genders: { Man: 0, Woman: 0 }, intents: Object.fromEntries(SUPPORTED_INTENTS.map((intent) => [intent, { total: 0, Man: 0, Woman: 0 }])), cities: { Delhi: 0, Ghaziabad: 0, Noida: 0 } };
  const dimensionSets = Object.fromEntries(['interests', 'lifestyles', 'values', 'conversationStyles', 'languages'].map((key) => [key, new Set()]));
  let photoSlots = 0;
  for (const profile of manifest.profiles) {
    assert(!ids.has(profile.userId) && !refs.has(profile.syntheticRefId) && !names.has(profile.profile.displayName), 'duplicate profile id, synthetic reference, or display name.');
    ids.add(profile.userId); refs.add(profile.syntheticRefId); names.add(profile.profile.displayName);
    assert(profile.syntheticBatchId === BATCH && profile.userId === profile.profile.userId, `${profile.syntheticRefId}: inconsistent synthetic identity mapping.`);
    assert(GENDERS.includes(profile.profile.genderIdentity), `${profile.syntheticRefId}: unsupported gender.`);
    assert(Number.isInteger(profile.profile.age) && profile.profile.age >= 18 && currentAge(profile.profile.dateOfBirth) === profile.profile.age, `${profile.syntheticRefId}: adult age/date mismatch.`);
    const intent = profile.discovery.intent;
    assert(SUPPORTED_INTENTS.includes(intent) && profile.discovery.mode === 'algorithmic', `${profile.syntheticRefId}: unsupported intent or mode.`);
    counts.genders[profile.profile.genderIdentity] += 1;
    counts.intents[intent].total += 1;
    counts.intents[intent][profile.profile.genderIdentity] += 1;
    assert(Object.hasOwn(counts.cities, profile.location.city), `${profile.syntheticRefId}: unsupported city.`);
    counts.cities[profile.location.city] += 1;
    assert(profile.location.country === 'India' && Number.isFinite(profile.location.latitude) && Number.isFinite(profile.location.longitude), `${profile.syntheticRefId}: invalid geography.`);
    const values = profile.profile;
    for (const key of Object.keys(dimensionSets)) {
      const allowed = key === 'interests' ? INTERESTS : key === 'lifestyles' ? LIFESTYLES : key === 'values' ? VALUES : key === 'conversationStyles' ? CONVERSATION_STYLES : LANGUAGES;
      assert(Array.isArray(values[key]) && values[key].length >= 2 && new Set(values[key]).size === values[key].length && values[key].every((value) => allowed.includes(value)), `${profile.syntheticRefId}: invalid ${key}.`);
      dimensionSets[key].add(values[key].join('|'));
    }
    assert(values.bio.length <= 300 && values.displayName.length <= 30 && values.bio.includes(values.promptAnswer) && PROMPTS.includes(values.selectedPrompt), `${profile.syntheticRefId}: invalid profile creation text.`);
    assert(Array.isArray(profile.photos.items) && profile.photos.items.length === 2, `${profile.syntheticRefId}: must plan two photos.`);
    for (const photo of profile.photos.items) {
      assert(photo.position === photo.slot - 1 && photo.isMain === (photo.slot === 1), `${profile.syntheticRefId}: invalid photo association plan.`);
      photoSlots += 1;
    }
    const signature = ['interests', 'lifestyles', 'values', 'conversationStyles', 'languages'].map((key) => [...values[key]].sort().join(',')).join(';');
    signatures.add(signature);
  }
  assert(counts.genders.Man === 50 && counts.genders.Woman === 50, 'gender distribution must be 50/50.');
  assert(counts.cities.Delhi === 40 && counts.cities.Ghaziabad === 40 && counts.cities.Noida === 20, 'city distribution must be Delhi 40, Ghaziabad 40, Noida 20.');
  for (const intent of SUPPORTED_INTENTS) assert(counts.intents[intent].total === 20 && counts.intents[intent].Man === 10 && counts.intents[intent].Woman === 10, `${intent} distribution must be 10 Man and 10 Woman.`);
  assert(photoSlots === PHOTO_COUNT, 'manifest must contain 200 planned photos.');
  assert(signatures.size === PROFILE_COUNT, 'compatibility dimension combinations must be unique per profile.');
  return {
    batch: BATCH,
    total: manifest.profiles.length,
    genders: counts.genders,
    intents: counts.intents,
    cities: counts.cities,
    photos: photoSlots,
    compatibilityDimensionCombinationCount: signatures.size,
    uniqueInterestCombinations: dimensionSets.interests.size,
    uniqueLifestyleCombinations: dimensionSets.lifestyles.size,
    uniqueValueCombinations: dimensionSets.values.size,
    uniqueConversationStyleCombinations: dimensionSets.conversationStyles.size,
    uniqueLanguageCombinations: dimensionSets.languages.size,
    minimumAge: Math.min(...manifest.profiles.map((p) => p.profile.age)),
    maximumAge: Math.max(...manifest.profiles.map((p) => p.profile.age)),
  };
}

async function atomicJson(file, value) {
  const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  await rename(temp, file);
}

async function prepareManifest() {
  const manifest = {
    manifestVersion: 1,
    syntheticBatchId: BATCH,
    generatedAtUtc: new Date().toISOString(),
    ageReferenceDate: UTC_DATE,
    identitySource: 'Fictional profiles created locally; no real people or personal account data used.',
    compatibilitySource: 'Curated Profile Creation attributes only; no behavioral or engagement data.',
    distribution: { total: PROFILE_COUNT, men: 50, women: 50, intents: 20, Delhi: 40, Ghaziabad: 40, Noida: 20 },
    portraits: { total: PHOTO_COUNT, perProfile: 2, model: MODEL, outputDimensions: `${OUTPUT_SIZE}x${OUTPUT_SIZE}`, referenceDimensions: `${REFERENCE_SIZE}x${REFERENCE_SIZE}` },
    profiles: Array.from({ length: PROFILE_COUNT }, (_, index) => buildProfile(index)),
  };
  const validation = validateManifest(manifest);
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  const existing = await readFile(MANIFEST_PATH, 'utf8').catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (existing !== null) assert(existing === serialized, `Refusing to overwrite a different existing manifest at ${MANIFEST_PATH}.`);
  else await writeFile(MANIFEST_PATH, serialized, { flag: 'wx', mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ manifestPath: MANIFEST_PATH, validation, estimatedNeurons: EXPECTED_BATCH_NEURONS, dailyLimit: DAILY_LIMIT, remainingAfterEstimatedBatch: DAILY_LIMIT - BASELINE_NEURONS - EXPECTED_BATCH_NEURONS }, null, 2)}\n`);
}

async function validateSavedManifest() {
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  const validation = validateManifest(manifest);
  process.stdout.write(`${JSON.stringify({ manifestPath: MANIFEST_PATH, validation }, null, 2)}\n`);
}

async function exists(file) { return stat(file).then(() => true, (error) => error.code === 'ENOENT' ? false : Promise.reject(error)); }
function expectedCost(slot) { return OUTPUT_NEURONS + (slot === 2 ? INPUT_NEURONS : 0); }
function seedFor(refId, slot) { return createHash('sha256').update(`${BATCH}:${refId}:${slot}`).digest().readUInt32BE(0) & 0x7fffffff; }
function imageRecordMap(manifest) { return new Map(manifest.profiles.map((profile) => [profile.syntheticRefId, profile.photos.items])); }
function pendingCost(manifest, completed) {
  let total = 0;
  for (const profile of manifest.profiles) for (const slot of [1, 2]) if (!completed.has(`${profile.syntheticRefId}:${slot}`)) total += expectedCost(slot);
  return Number(total.toFixed(2));
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function generate() {
  assert(process.env.CHOCOLATE_CF_FREE_DAILY_LIMIT_CONFIRMED === 'yes', 'Free daily 10,000-Neuron allowance was not confirmed for this run.');
  assert(BASELINE_NEURONS + EXPECTED_BATCH_NEURONS <= DAILY_LIMIT, 'Expected batch usage exceeds the daily free allowance.');
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  const validation = validateManifest(manifest);
  const credentials = await loadCloudflareEnv();
  const priorOutput = await exists(OUTPUT_DIR);
  let progress;
  if (!priorOutput) {
    await mkdir(OUTPUT_DIR, { recursive: false, mode: 0o700 });
    progress = {
      manifestVersion: 1,
      syntheticBatchId: BATCH,
      model: MODEL,
      startedAt: new Date().toISOString(),
      dailyLimitNeurons: DAILY_LIMIT,
      baselineNeurons: BASELINE_NEURONS,
      estimatedBatchNeurons: EXPECTED_BATCH_NEURONS,
      inferenceRequestsStarted: 0,
      cumulativeBudgetedNeurons: 0,
      apiReportedNeurons: 0,
      apiReportedRequestCount: 0,
      inFlightRequest: null,
      uncertainRequest: null,
      status: 'ready',
      photographs: [],
    };
    await atomicJson(PROGRESS_PATH, progress);
  } else {
    assert(await exists(PROGRESS_PATH), 'Output directory exists without a progress file; refusing to overwrite or infer again.');
    progress = JSON.parse(await readFile(PROGRESS_PATH, 'utf8'));
    assert(progress.syntheticBatchId === BATCH && progress.model === MODEL, 'Progress file is for another batch/model.');
    assert(!progress.inFlightRequest && !progress.uncertainRequest, 'A previous request may have been billed; refusing automatic retry.');
    assert(progress.status !== 'complete', 'Generation is already complete; refusing duplicate inference.');
  }
  const completed = new Set(progress.photographs.map((photo) => `${photo.syntheticRefId}:${photo.slot}`));
  const hashes = new Set(progress.photographs.map((photo) => photo.sha256));
  let lastRequestStartedAt = 0;
  const alreadySpent = Number(progress.cumulativeBudgetedNeurons || 0);

  try {
    progress.status = 'running';
    await atomicJson(PROGRESS_PATH, progress);
    for (let profileIndex = 0; profileIndex < manifest.profiles.length; profileIndex += 1) {
      const profile = manifest.profiles[profileIndex];
      const photos = imageRecordMap(manifest).get(profile.syntheticRefId);
      for (const slot of [1, 2]) {
        const key = `${profile.syntheticRefId}:${slot}`;
        if (completed.has(key)) continue;
        const estimate = expectedCost(slot);
        const knownSpend = Number(progress.cumulativeBudgetedNeurons || 0);
        const projection = BASELINE_NEURONS + knownSpend + pendingCost(manifest, completed);
        assert(projection <= DAILY_LIMIT, `Projected usage (${projection}) would exceed the 10,000-Neuron daily limit; stopped before the next request.`);

        let reference = null;
        let referenceRecord = null;
        if (slot === 2) {
          referenceRecord = photos.find((photo) => photo.slot === 1 && photo.status === 'generated');
          assert(referenceRecord, `${profile.syntheticRefId}: photo 01 is not verified; identity-reference generation cannot continue.`);
          reference = resizeImageForReference(await readFile(path.resolve(ROOT, referenceRecord.relativePath)), REFERENCE_SIZE);
        }
        const delay = Math.max(0, 3_100 - (Date.now() - lastRequestStartedAt));
        if (delay) await sleep(delay);
        const startedAt = new Date().toISOString();
        lastRequestStartedAt = Date.now();
        progress.inferenceRequestsStarted += 1;
        progress.inFlightRequest = { syntheticRefId: profile.syntheticRefId, slot, startedAt, maximumExpectedNeurons: estimate };
        await atomicJson(PROGRESS_PATH, progress);

        const response = await callModel({
          accountId: credentials.accountId,
          token: credentials.token,
          prompt: slot === 1 ? promptForFirst(profile, profileIndex) : promptForReference(profile, profileIndex),
          reference,
          seed: seedFor(profile.syntheticRefId, slot),
        });
        const digest = createHash('sha256').update(response.image).digest('hex');
        assert(!hashes.has(digest), `Duplicate image bytes returned for ${profile.syntheticRefId} photo ${slot}; stopped without retry.`);
        const saved = await writeImageExclusive(OUTPUT_DIR, profile.syntheticRefId, slot, response.image);
        const item = photos.find((photo) => photo.slot === slot);
        Object.assign(item, {
          filename: saved.filename,
          relativePath: path.relative(ROOT, saved.path).split(path.sep).join('/'),
          format: response.format,
          mimeType: response.format === 'jpeg' ? 'image/jpeg' : 'image/png',
          width: response.width,
          height: response.height,
          sizeBytes: saved.sizeBytes,
          sha256: saved.sha256,
          status: 'generated',
          usedReferenceImage: slot === 2,
          reference: slot === 2 ? { field: 'input_image_0', sourceFilename: referenceRecord.filename, sourceSha256: referenceRecord.sha256, sentDimensions: `${REFERENCE_SIZE}x${REFERENCE_SIZE}` } : null,
        });
        hashes.add(saved.sha256);
        completed.add(key);
        const reported = Number.isFinite(response.actualNeuronUsage) ? response.actualNeuronUsage : null;
        const budgeted = reported ?? estimate;
        progress.photographs.push({
          syntheticRefId: profile.syntheticRefId,
          slot,
          filename: saved.filename,
          relativePath: item.relativePath,
          format: response.format,
          mimeType: item.mimeType,
          width: response.width,
          height: response.height,
          sizeBytes: saved.sizeBytes,
          sha256: saved.sha256,
          actualNeuronUsageReportedByApi: reported,
          budgetedNeuronUsage: budgeted,
          usageSource: reported === null ? 'published-model-tile-rate' : 'Cloudflare-response',
          usedReferenceImage: slot === 2,
          referenceSourceSha256: slot === 2 ? referenceRecord.sha256 : null,
          requestStartedAt: startedAt,
          responseHttpStatus: response.httpStatus,
        });
        progress.cumulativeBudgetedNeurons = Number((Number(progress.cumulativeBudgetedNeurons || 0) + budgeted).toFixed(2));
        if (reported !== null) {
          progress.apiReportedNeurons = Number((progress.apiReportedNeurons + reported).toFixed(2));
          progress.apiReportedRequestCount += 1;
        }
        progress.inFlightRequest = null;
        await atomicJson(MANIFEST_PATH, manifest);
        await atomicJson(PROGRESS_PATH, progress);

        process.stdout.write(`${JSON.stringify({ event: 'photo-validated', ref: profile.syntheticRefId, slot, verifiedPhotos: completed.size, totalPhotos: PHOTO_COUNT, expectedOrReportedNeuronsThisCall: budgeted, usageSource: reported === null ? 'documented tile rate' : 'API response', cumulativeBudgetedNeurons: progress.cumulativeBudgetedNeurons, remainingDailyAllowance: DAILY_LIMIT - BASELINE_NEURONS - progress.cumulativeBudgetedNeurons })}\n`);
      }
      if ((profileIndex + 1) % 5 === 0) {
        process.stdout.write(`${JSON.stringify({ event: 'five-profile-checkpoint', completedProfiles: profileIndex + 1, verifiedPhotos: completed.size, cumulativeBudgetedNeurons: progress.cumulativeBudgetedNeurons, remainingDailyAllowance: DAILY_LIMIT - BASELINE_NEURONS - progress.cumulativeBudgetedNeurons })}\n`);
      }
    }

    const finalHashes = new Set();
    for (const profile of manifest.profiles) {
      assert(profile.photos.items.length === 2 && profile.photos.items.every((photo) => photo.status === 'generated'), `${profile.syntheticRefId}: two generated portraits are required.`);
      const first = profile.photos.items.find((photo) => photo.slot === 1);
      const second = profile.photos.items.find((photo) => photo.slot === 2);
      assert(second.usedReferenceImage && second.reference?.sourceSha256 === first.sha256, `${profile.syntheticRefId}: second photo is not linked to the first identity reference.`);
      for (const photo of profile.photos.items) {
        const bytes = await readFile(path.resolve(ROOT, photo.relativePath));
        const inspected = inspectImage(bytes, { expectedWidth: OUTPUT_SIZE, expectedHeight: OUTPUT_SIZE });
        assert(inspected.format === photo.format && hash(bytes) === photo.sha256 && bytes.length === photo.sizeBytes, `${photo.filename}: byte validation failed.`);
        assert(!finalHashes.has(photo.sha256), `${photo.filename}: image hash is duplicated.`);
        finalHashes.add(photo.sha256);
      }
    }
    assert(finalHashes.size === PHOTO_COUNT, 'Not all 200 portraits are distinct.');
    assert(BASELINE_NEURONS + progress.cumulativeBudgetedNeurons <= DAILY_LIMIT, 'Final budget accounting exceeded the daily limit.');
    progress.status = 'complete';
    progress.completedAt = new Date().toISOString();
    progress.inFlightRequest = null;
    await atomicJson(MANIFEST_PATH, manifest);
    await atomicJson(PROGRESS_PATH, progress);
    process.stdout.write(`${JSON.stringify({ event: 'generation-complete', profiles: PROFILE_COUNT, photographs: finalHashes.size, uniqueImageHashes: finalHashes.size, estimatedOrApiReportedNeuronUsage: progress.cumulativeBudgetedNeurons, apiReportedNeuronUsage: progress.apiReportedRequestCount === PHOTO_COUNT ? progress.apiReportedNeurons : null, apiRequestsWithReportedUsage: progress.apiReportedRequestCount, dailyLimit: DAILY_LIMIT, remainingDailyAllowance: DAILY_LIMIT - BASELINE_NEURONS - progress.cumulativeBudgetedNeurons, manifest: MANIFEST_PATH, outputDirectory: OUTPUT_DIR }, null, 2)}\n`);
  } catch (error) {
    if (progress.inFlightRequest) {
      progress.uncertainRequest = { ...progress.inFlightRequest, possibleNeurons: progress.inFlightRequest.maximumExpectedNeurons, reason: 'request failed or process stopped before a verified output was checkpointed; do not retry automatically.' };
    }
    progress.inFlightRequest = null;
    progress.status = 'stopped';
    progress.lastError = `${error?.name || 'Error'}: ${error?.message || 'generation stopped'}`;
    progress.stoppedAt = new Date().toISOString();
    await atomicJson(PROGRESS_PATH, progress);
    process.stderr.write(`${JSON.stringify({ event: 'generation-stopped', verifiedPhotos: completed.size, inferenceRequestsStarted: progress.inferenceRequestsStarted, cumulativeBudgetedNeurons: progress.cumulativeBudgetedNeurons, possibleUnreportedRequestNeurons: progress.uncertainRequest?.possibleNeurons ?? 0, automaticRetry: false, reason: progress.lastError })}\n`);
    throw error;
  }
}

const command = process.argv[2];
if (command === '--prepare-manifest') await prepareManifest();
else if (command === '--validate-manifest') await validateSavedManifest();
else if (command === '--generate') await generate();
else throw new Error('usage: node scripts/generate-choc100-local.mjs --prepare-manifest|--validate-manifest|--generate');
