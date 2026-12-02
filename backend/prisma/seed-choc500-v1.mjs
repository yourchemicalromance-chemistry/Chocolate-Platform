// Deterministic CHOCOLATE MVP population. Run from backend/ with:
//   node prisma/seed-choc500-v1.mjs --dry-run
//   node prisma/seed-choc500-v1.mjs --apply
// Requires 500 independently generated, licensed WebP portraits named 001.webp..500.webp
// under prisma/seed-assets/choc500-v1. No photo or identity is downloaded by this script.
import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const { Pool } = pg;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const BATCH = 'choc500-v1';
const TOTAL = 500;
const REFERENCE_DATE = '2026-11-27';
const TODAY = new Date(`${REFERENCE_DATE}T00:00:00Z`);
const PHOTO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), 'seed-assets', BATCH);
const MANIFEST_PATH = resolve(PHOTO_DIR, 'manifest.json');
const MEDIA_ROOT = resolve(process.env.MEDIA_STORAGE_ROOT || '/srv/chocolate-media');
const CITIES = [
  { name: 'Delhi', areas: [
    { name: 'Hauz Khas', lat: 28.5494, lon: 77.2001 }, { name: 'Dwarka', lat: 28.5921, lon: 77.0460 },
    { name: 'Lajpat Nagar', lat: 28.5677, lon: 77.2433 }, { name: 'Rohini', lat: 28.7495, lon: 77.0565 },
    { name: 'Saket', lat: 28.5245, lon: 77.2066 }, { name: 'Karol Bagh', lat: 28.6514, lon: 77.1907 },
    { name: 'Vasant Kunj', lat: 28.5207, lon: 77.1588 }, { name: 'Janakpuri', lat: 28.6219, lon: 77.0878 },
    { name: 'Pitampura', lat: 28.7033, lon: 77.1322 }, { name: 'Shahdara', lat: 28.6734, lon: 77.2891 },
  ] },
  { name: 'Ghaziabad', areas: [
    { name: 'Indirapuram', lat: 28.6414, lon: 77.3697 }, { name: 'Vaishali', lat: 28.6488, lon: 77.3391 },
    { name: 'Raj Nagar', lat: 28.7010, lon: 77.4350 }, { name: 'Crossings Republik', lat: 28.6263, lon: 77.4378 },
    { name: 'Kaushambi', lat: 28.6455, lon: 77.3242 }, { name: 'Vasundhara', lat: 28.6633, lon: 77.3660 },
    { name: 'Kavi Nagar', lat: 28.6723, lon: 77.4385 }, { name: 'Nehru Nagar', lat: 28.6698, lon: 77.4330 },
    { name: 'Siddharth Vihar', lat: 28.6281, lon: 77.4140 }, { name: 'Sanjay Nagar', lat: 28.6930, lon: 77.4670 },
  ] },
];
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
const PROMPTS = [
  'A little thing that makes me happy...',
  'My ideal weekend looks like...',
  "Something I'd love to share with someone...",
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
const INTERESTS = ['Music', 'Travel', 'Fitness', 'Food', 'Movies', 'Books', 'Art', 'Gaming', 'Nature', 'Technology', 'Pets', 'Spirituality'];
const LANGUAGES = ['English', 'Hindi', 'Bengali', 'Tamil', 'Telugu', 'Marathi', 'Gujarati', 'Kannada', 'Urdu', 'Other'];
const LIFESTYLES = ['Active', 'Relaxed', 'Social', 'Homebody', 'Adventurous', 'Balanced', 'Career-focused'];
const VALUES = ['Honesty', 'Emotional connection', 'Humour', 'Ambition', 'Family', 'Kindness', 'Stability', 'Adventure', 'Intellectual chemistry', 'Affection'];
const CONVERSATION = ['Deep conversations', 'Playful banter', 'Spontaneous chats', 'Meaningful topics', 'Light and fun', 'A bit of everything'];
const EXTRA_LANGUAGES = ['Urdu', 'Bengali', 'Gujarati', 'Marathi', 'Tamil', 'Telugu', 'Kannada', 'Other'];
const INTENTS = ['Long-term relationship', 'Meaningful connection', 'Companionship', 'Taking it slowly'];
const MODES = ['algorithmic', 'browse', 'kismat'];

function digest(value) { return createHash('sha256').update(value).digest('hex'); }
function uuid(ref) {
  const bytes = createHash('sha256').update(`${BATCH}:${ref}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function pick(list, i, shift = 0) { return list[(i + shift) % list.length]; }
function adultDob(i) {
  const age = 18 + (i * 13 % 28);
  const year = TODAY.getUTCFullYear() - age;
  const month = i % (TODAY.getUTCMonth() + 1);
  const monthDays = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = 1 + i % Math.min(TODAY.getUTCDate(), monthDays);
  const date = new Date(Date.UTC(year, month, day));
  return date.toISOString().slice(0, 10);
}
function calculateAge(dateValue) {
  const [year, month, day] = dateValue.split('-').map(Number);
  let age = TODAY.getUTCFullYear() - year;
  if (TODAY.getUTCMonth() + 1 < month || (TODAY.getUTCMonth() + 1 === month && TODAY.getUTCDate() < day)) age -= 1;
  return age;
}
function profileFor(n) {
  const i = n - 1;
  const woman = n <= 280;
  const localIndex = woman ? i : i - 280;
  const first = pick(woman ? WOMEN_FIRST : MEN_FIRST, localIndex);
  const surname = pick(SURNAMES, Math.floor(localIndex / (woman ? WOMEN_FIRST.length : MEN_FIRST.length)));
  const city = CITIES[i % CITIES.length];
  const area = city.areas[Math.floor(i / CITIES.length) % city.areas.length];
  const offsetA = (((i * 37) % 9) - 4) * 0.0006;
  const offsetB = (((i * 61) % 9) - 4) * 0.0006;
  const gender = woman ? 'Woman' : 'Man';
  const meeting = i % 5 === 0 ? 'Everyone' : woman ? 'Men' : 'Women';
  const interests = [0, 1, 2].map(k => pick(INTERESTS, i * 3 + k * 4));
  const languages = ['English', 'Hindi', ...(i % 3 === 0 ? [pick(EXTRA_LANGUAGES, i)] : [])];
  const promptAnswer = pick(PROMPT_ANSWERS, i * 7);
  const bio = `${pick(BIOS_A, i)} ${pick(BIOS_B, Math.floor(i / BIOS_A.length))} One small joy is ${promptAnswer}.`;
  const nnn = String(n).padStart(3, '0');
  const id = uuid(`user:${nnn}`);
  const ref = `choc500-v1-${nnn}`;
  const dateOfBirth = adultDob(i);
  const photoSlots = Array.from({ length: 3 }, (_, slotIndex) => {
    const slot = slotIndex + 1;
    const photoSuffix = String(slot).padStart(2, '0');
    const assetId = uuid(`photo-asset:${nnn}:${photoSuffix}`);
    return {
      position: slotIndex,
      slot,
      isMain: slotIndex === 0,
      assetId,
      profilePhotoId: uuid(`profile-photo:${nnn}:${photoSuffix}`),
      filename: `${ref}_${photoSuffix}.webp`,
      relativePath: `${ref}/${ref}_${photoSuffix}.webp`,
      storageKey: `photos/${id}/${assetId}.webp`,
      status: 'awaiting-generation',
    };
  });
  const verificationAssetId = uuid(`verification-asset:${nnn}`);
  const sessionId = uuid(`verification-session:${nnn}`);
  const verificationId = uuid(`verification:${nnn}`);
  return {
    n, nnn, id, verificationAssetId, sessionId, verificationId,
    ref, syntheticBatchId: BATCH, woman, gender, name: `${first} ${surname}`, first, surname,
    email: `choc500-v1-${nnn}@example.invalid`, mobile: `+000${String(n).padStart(12, '0')}`,
    dob: dateOfBirth, age: calculateAge(dateOfBirth), meeting, city: city.name, area: area.name,
    lat: area.lat + offsetA, lon: area.lon + offsetB,
    radius: [10, 25, 50, 100][i % 4], searchRadius: [5, 10, 25, 50, 100][i % 5], interests, languages,
    lifestyles: [pick(LIFESTYLES, i), pick(LIFESTYLES, i + 2), pick(LIFESTYLES, i + 4)],
    values: [pick(VALUES, i), pick(VALUES, i + 4), pick(VALUES, i + 7)],
    conversation: [pick(CONVERSATION, i), pick(CONVERSATION, i + 2)],
    bio, prompt: pick(PROMPTS, i), promptAnswer, intent: pick(INTENTS, i), mode: pick(MODES, i), photoSlots,
    verificationKey: `videos/${id}/${verificationAssetId}.mp4`,
  };
}
const profiles = Array.from({ length: TOTAL }, (_, i) => profileFor(i + 1));

const ALLOWED = {
  genders: ['Woman', 'Man', 'Non-binary', 'Genderqueer', 'Another identity'],
  meeting: ['Women', 'Men', 'Non-binary People', 'Everyone', 'Prefer not to say'],
  languages: ['English', 'Hindi', 'Bengali', 'Tamil', 'Telugu', 'Marathi', 'Gujarati', 'Kannada', 'Urdu', 'Other'],
  interests: ['Music', 'Travel', 'Fitness', 'Food', 'Movies', 'Books', 'Art', 'Gaming', 'Nature', 'Technology', 'Pets', 'Spirituality'],
  lifestyles: ['Active', 'Relaxed', 'Social', 'Homebody', 'Adventurous', 'Balanced', 'Career-focused'],
  values: ['Honesty', 'Emotional connection', 'Humour', 'Ambition', 'Family', 'Kindness', 'Stability', 'Adventure', 'Intellectual chemistry', 'Affection'],
  conversation: ['Deep conversations', 'Playful banter', 'Spontaneous chats', 'Meaningful topics', 'Light and fun', 'A bit of everything'],
};
function profileManifestRecord(p) {
  return {
    syntheticRefId: p.ref,
    syntheticBatchId: p.syntheticBatchId,
    userId: p.id,
    user: {
      id: p.id,
      fullName: p.name,
      email: p.email,
      mobileNumber: p.mobile,
      dateOfBirth: p.dob,
      age: p.age,
      accountStatus: 'ACTIVE',
      emailVerified: false,
      mobileVerified: false,
      is18PlusDeclared: true,
      isSynthetic: true,
    },
    profile: {
      userId: p.id,
      displayName: p.name,
      age: p.age,
      dateOfBirth: p.dob,
      genderIdentity: p.gender,
      interestedIn: [p.meeting],
      bio: p.bio,
      selectedPrompt: p.prompt,
      promptAnswer: p.promptAnswer,
      languages: p.languages,
      interests: p.interests,
      lifestyles: p.lifestyles,
      values: p.values,
      conversationStyles: p.conversation,
      completedAt: null,
    },
    discovery: {
      intent: p.intent,
      mode: p.mode,
      nearbyRadiusKm: p.radius,
      searchRadiusKm: p.searchRadius,
      discoverable: true,
    },
    location: {
      country: 'India',
      city: p.city,
      neighborhood: p.area,
      latitude: Number(p.lat.toFixed(6)),
      longitude: Number(p.lon.toFixed(6)),
    },
    photos: {
      status: 'pending-generation',
      requiredForOnboardingCompletion: true,
      items: p.photoSlots.map(({ slot, position, isMain, filename, relativePath }) => ({
        slot, position, isMain, filename, relativePath,
        status: 'pending-generation',
      })),
    },
    ageVerificationFixture: 'pending-photo-generation-and-seed',
  };
}
function validatePopulation() {
  const records = profiles.map(profileManifestRecord);
  const unique = key => new Set(profiles.map(profile => profile[key])).size;
  const photoSlots = profiles.flatMap(profile => profile.photoSlots);
  const uniquePhotoNames = new Set(photoSlots.map(photo => photo.filename)).size;
  const uniquePhotoAssetIds = new Set(photoSlots.map(photo => photo.assetId)).size;
  const uniqueProfilePhotoIds = new Set(photoSlots.map(photo => photo.profilePhotoId)).size;
  const allAllowed = (items, list) => Array.isArray(items) && items.length > 0 && items.every(item => list.includes(item)) && new Set(items).size === items.length;
  const errors = [];
  if (profiles.length !== 500) errors.push(`Expected 500 records; found ${profiles.length}.`);
  if (profiles.filter(p => p.gender === 'Woman').length !== 280) errors.push('Expected exactly 280 women.');
  if (profiles.filter(p => p.gender === 'Man').length !== 220) errors.push('Expected exactly 220 men.');
  for (const key of ['id', 'ref', 'name', 'email', 'mobile', 'bio']) if (unique(key) !== 500) errors.push(`${key} values are not unique.`);
  for (const p of profiles) {
    if (!ALLOWED.genders.includes(p.gender)) errors.push(`${p.ref}: unsupported gender identity.`);
    if (p.age < 18 || p.age > 45 || calculateAge(p.dob) !== p.age) errors.push(`${p.ref}: age or date of birth is outside 18–45 or inconsistent.`);
    if (!['Delhi', 'Ghaziabad'].includes(p.city)) errors.push(`${p.ref}: unsupported city.`);
    if (p.name.length > 30 || !p.bio.trim() || p.bio.length > 300 || !PROMPTS.includes(p.prompt)) errors.push(`${p.ref}: missing or invalid onboarding text.`);
    if (!allAllowed([p.meeting], ALLOWED.meeting)) errors.push(`${p.ref}: invalid meeting preference.`);
    if (!allAllowed(p.languages, ALLOWED.languages)) errors.push(`${p.ref}: invalid or duplicate language values.`);
    if (!allAllowed(p.interests, ALLOWED.interests)) errors.push(`${p.ref}: invalid or duplicate interests.`);
    if (!allAllowed(p.lifestyles, ALLOWED.lifestyles)) errors.push(`${p.ref}: invalid or duplicate lifestyle values.`);
    if (!allAllowed(p.values, ALLOWED.values)) errors.push(`${p.ref}: invalid or duplicate personal values.`);
    if (!allAllowed(p.conversation, ALLOWED.conversation)) errors.push(`${p.ref}: invalid or duplicate conversation styles.`);
    const city = CITIES.find(item => item.name === p.city);
    const area = city?.areas.find(item => item.name === p.area);
    const distanceToAreaKm = area ? Math.hypot((p.lat - area.lat) * 111, (p.lon - area.lon) * 103) : Infinity;
    if (!area || !Number.isFinite(p.lat) || !Number.isFinite(p.lon) || p.lat < 28.45 || p.lat > 28.85 || p.lon < 77.0 || p.lon > 77.58 || distanceToAreaKm > 0.5) errors.push(`${p.ref}: invalid or misplaced Delhi/Ghaziabad location.`);
    if (p.photoSlots.length !== 3 || new Set(p.photoSlots.map(photo => photo.filename)).size !== 3) errors.push(`${p.ref}: expected three uniquely named future photo slots.`);
  }
  const report = {
    total: profiles.length,
    women: profiles.filter(p => p.gender === 'Woman').length,
    men: profiles.filter(p => p.gender === 'Man').length,
    uniqueUserIds: unique('id'),
    uniqueSyntheticReferences: unique('ref'),
    uniqueDisplayNames: unique('name'),
    uniqueEmails: unique('email'),
    uniqueMobilePlaceholders: unique('mobile'),
    uniqueBiographies: unique('bio'),
    minimumAge: Math.min(...profiles.map(p => p.age)),
    maximumAge: Math.max(...profiles.map(p => p.age)),
    locations: Object.fromEntries(CITIES.map(city => [city.name, profiles.filter(p => p.city === city.name).length])),
    neighborhoodCount: new Set(profiles.map(p => `${p.city}/${p.area}`)).size,
    schemaCompatibleProfiles: records.filter(record => ALLOWED.genders.includes(record.profile.genderIdentity) && record.profile.bio.length <= 300).length,
    profilePhotos: records.reduce((sum, record) => sum + record.photos.items.length, 0),
    uniquePhotoFilenames: uniquePhotoNames,
    uniquePhotoAssetIds,
    uniqueProfilePhotoIds,
    onboardingIncompleteOnlyForPhotos: records.filter(record => record.photos.items.length === 3 && record.profile.completedAt === null).length,
    invalidProfiles: errors,
  };
  if (uniquePhotoNames !== 1500 || uniquePhotoAssetIds !== 1500 || uniqueProfilePhotoIds !== 1500) errors.push('Future photo filenames or relationship IDs are not globally unique.');
  return { records, report, errors };
}

const exportIndex = process.argv.indexOf('--export-profiles');
if (exportIndex >= 0) {
  const outputPath = resolve(process.argv[exportIndex + 1] || resolve(ROOT, 'prisma/generated-data/choc500-v1/profiles.json'));
  const { records, report, errors } = validatePopulation();
  if (errors.length) throw new Error(`Profile validation failed: ${errors.slice(0, 5).join(' ')}`);
  const output = {
    manifestVersion: 1,
    syntheticBatchId: BATCH,
    ageReferenceDate: REFERENCE_DATE,
    identitySource: 'Locally generated fictional profile data; not sourced from real people.',
    distribution: { total: 500, women: 280, men: 220 },
    locationScope: ['Delhi', 'Ghaziabad'],
    photographs: { generated: false, expected: 1500, perProfile: 3 },
    profiles: records,
  };
  await mkdir(dirname(outputPath), { recursive: true });
  const serialized = `${JSON.stringify(output, null, 2)}\n`;
  const existing = await readFile(outputPath, 'utf8').catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (existing !== null && existing !== serialized) throw new Error(`Refusing to overwrite a different existing manifest at ${outputPath}.`);
  if (existing === null) await writeFile(outputPath, serialized, { flag: 'wx' });
  console.log(JSON.stringify({ manifestPath: outputPath, ...report }, null, 2));
  process.exit(0);
}

if (process.argv.includes('--population-check')) {
  const { report, errors } = validatePopulation();
  if (errors.length) throw new Error(`Population generator validation failed: ${errors.slice(0, 5).join(' ')}`);
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

function tuples(rows, columns) {
  const values = [];
  const sqlRows = rows.map(row => {
    const placeholders = columns.map(value => { values.push(row[value]); return `$${values.length}`; });
    return `(${placeholders.join(',')})`;
  });
  return { values, sqlRows: sqlRows.join(',') };
}
async function insertMany(client, table, columns, rows, conflict = 'DO NOTHING') {
  if (!rows.length) return;
  const { values, sqlRows } = tuples(rows, columns);
  const columnList = columns.map(column => `"${column}"`).join(',');
  await client.query(`INSERT INTO "${table}" (${columnList}) VALUES ${sqlRows} ON CONFLICT ${conflict}`, values);
}
function sqlTime() { return new Date(); }
function photoMetadata(file) {
  // A WebP file must be RIFF/WEBP with dimensions supported by the media service.
  if (file.length < 30 || file.toString('ascii', 0, 4) !== 'RIFF' || file.toString('ascii', 8, 12) !== 'WEBP') throw new Error('Each portrait must be a valid WebP file.');
  const chunk = file.toString('ascii', 12, 16);
  let width; let height;
  if (chunk === 'VP8X' && file.length >= 30) {
    width = 1 + file.readUIntLE(24, 3); height = 1 + file.readUIntLE(27, 3);
  } else if (chunk === 'VP8L' && file.length >= 25 && file[20] === 0x2f) {
    width = 1 + file[21] + ((file[22] & 0x3f) << 8);
    height = 1 + (file[22] >> 6) + (file[23] << 2) + ((file[24] & 0x0f) << 10);
  } else if (chunk === 'VP8 ' && file.length >= 30 && file[23] === 0x9d && file[24] === 0x01 && file[25] === 0x2a) {
    width = file.readUInt16LE(26) & 0x3fff;
    height = file.readUInt16LE(28) & 0x3fff;
  } else throw new Error('Portrait must use a valid VP8, VP8L or VP8X WebP encoding.');
  if (width < 300 || height < 300 || width > 2048 || height > 2048 || file.length > 12_000_000) throw new Error('Portrait dimensions or size are outside the accepted range.');
  return { width, height };
}

async function main() {
  dotenv.config({ path: resolve(ROOT, '.env') });
  const apply = process.argv.includes('--apply');
  const dryRun = process.argv.includes('--dry-run') || !apply;
  if (apply && dryRun) throw new Error('Choose either --apply or --dry-run.');
  const conn = process.env.DATABASE_URL;
  if (!conn) throw new Error('DATABASE_URL is required.');
  const host = new URL(conn).hostname;
  if (!host.endsWith('.aivencloud.com')) throw new Error('Refusing a non-Aiven database host.');
  const caPath = resolve(ROOT, 'ca.pem');
  const ca = await readFile(caPath, 'utf8');
  const pool = new Pool({ connectionString: conn, ssl: { ca, rejectUnauthorized: true }, max: 2, application_name: 'choc500-v1-seeder' });
  const files = [];
  try {
    const expectedPhotos = profiles.flatMap(profile => profile.photoSlots.map(slot => ({ profile, slot, photoSource: resolve(PHOTO_DIR, slot.relativePath) })));
    for (const photo of expectedPhotos) {
      const contents = await readFile(photo.photoSource);
      const dimensions = photoMetadata(contents);
      files.push({ ...photo, contents, dimensions, bytes: contents.length, sha256: digest(contents) });
    }
    const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
    if (manifest.batch !== BATCH || manifest.version !== 1 || !Array.isArray(manifest.photos) || manifest.photos.length !== TOTAL * 3) {
      throw new Error('Portrait manifest must describe exactly three images per profile in this versioned batch.');
    }
    const manifestByRefSlot = new Map(manifest.photos.map(photo => [`${photo.ref}:${photo.slot}`, photo]));
    if (manifestByRefSlot.size !== TOTAL * 3) throw new Error('Portrait manifest profile/slot references must be unique.');
    for (const file of files) {
      const photo = manifestByRefSlot.get(`${file.profile.ref}:${file.slot.slot}`);
      if (!photo || photo.file !== file.slot.relativePath || photo.sha256 !== file.sha256 || !['generated', 'licensed'].includes(photo.provenance)) {
        throw new Error(`Portrait provenance or checksum validation failed for ${file.profile.ref} slot ${file.slot.slot}.`);
      }
      if (photo.provenance === 'generated' && !photo.generator) throw new Error(`Generated portrait ${file.profile.ref} slot ${file.slot.slot} is missing its generator record.`);
      if (photo.provenance === 'licensed' && (!photo.license || !photo.source || !photo.attribution)) throw new Error(`Licensed portrait ${file.profile.ref} slot ${file.slot.slot} is missing its license record.`);
    }
    if (new Set(files.map(file => file.sha256)).size !== TOTAL * 3) throw new Error('Portrait files must be unique.');
    const [dbInfo] = (await pool.query('SELECT current_database() AS name, current_user AS role')).rows;
    const expected = profiles;
    const refs = expected.map(row => row.ref);
    const emails = expected.map(row => row.email);
    const mobiles = expected.map(row => row.mobile);
    const ids = expected.map(row => row.id);
    const collision = await pool.query(
      `SELECT "id", "isSynthetic", "syntheticBatchId" FROM "User" WHERE "id" = ANY($1::uuid[]) OR "email" = ANY($2::text[]) OR "mobileNumber" = ANY($3::text[]) OR "syntheticRefId" = ANY($4::text[])`,
      [ids, emails, mobiles, refs],
    );
    for (const row of collision.rows) {
      if (row.isSynthetic !== true || row.syntheticBatchId !== BATCH || !ids.includes(row.id)) {
        throw new Error('Collision found with a non-batch account; no database writes were made.');
      }
    }
    const before = await pool.query(`SELECT count(*)::int AS count FROM "User" WHERE "isSynthetic" = true AND "syntheticBatchId" = $1`, [BATCH]);
    const diskBytes = files.reduce((sum, file) => sum + file.bytes, 0);
    const disk = await stat(MEDIA_ROOT).catch(() => null);
    if (apply && !disk) throw new Error('MEDIA_STORAGE_ROOT is unavailable; no database writes were made.');
    if (apply && disk && !disk.isDirectory()) throw new Error('MEDIA_STORAGE_ROOT is not a directory.');
    if (apply && process.getuid?.() !== 1000) throw new Error('Run the seeder as the backend media owner (UID 1000) so the service can read the portraits.');
    const genuineBefore = await pool.query(`SELECT md5(string_agg(concat_ws('|', u."id", u."accountStatus", u."tokenVersion", coalesce(hv."status"::text, ''), coalesce(hv."mediaProcessingStatus"::text, '')), ',' ORDER BY u."id", hv."id")) AS fingerprint FROM "User" u LEFT JOIN "HumanVerification" hv ON hv."userId" = u."id" WHERE u."isSynthetic" = false OR u."isSynthetic" IS NULL`);
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', database: dbInfo.name, role: dbInfo.role, batch: BATCH, population: { women: 280, men: 220, total: TOTAL }, existingBatchAccounts: before.rows[0].count, photoAssetsValidated: files.length, photoBytes: diskBytes, genuineAccountFingerprintCaptured: true }, null, 2));
    if (dryRun) return;

    const now = sqlTime();
    const finalPaths = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL lock_timeout = \'10s\'');
      await client.query('SET LOCAL statement_timeout = \'120s\'');
      for (const item of files) {
        const target = resolve(MEDIA_ROOT, item.slot.storageKey);
        if (!target.startsWith(`${MEDIA_ROOT}/`)) throw new Error('Invalid media storage path.');
        await mkdir(dirname(target), { recursive: true, mode: 0o750 });
        const directory = await stat(dirname(target));
        if (directory.uid !== 1000 || (directory.mode & 0o027) !== 0) throw new Error('Synthetic photo directory ownership or permissions are unsafe.');
        const existing = await readFile(target).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
        if (existing && digest(existing) !== item.sha256) throw new Error('An existing media file differs from the expected generated portrait; no database writes were made.');
        if (!existing) {
          await copyFile(item.photoSource, target);
          finalPaths.push(target);
        }
        await chmod(target, 0o640);
        if ((await stat(target)).uid !== 1000) throw new Error('Synthetic photo file is not owned by the backend media user.');
      }
      const quota = await client.query(`SELECT "id", "maxBytes", "usedBytes", "reservedBytes" FROM "MediaStorageQuota" FOR UPDATE`);
      if (quota.rows.length !== 1) throw new Error('Media storage quota must contain exactly one initialized row.');
      const used = files.reduce((sum, item) => sum + BigInt(item.bytes), 0n);
      const q = quota.rows[0];
      const prior = await client.query(`SELECT coalesce(sum("storedSizeBytes"),0)::bigint AS bytes FROM "MediaAsset" WHERE "userId" = ANY($1::uuid[]) AND "type" = 'PROFILE_PHOTO' AND "processingStatus" = 'READY'`, [ids]);
      const newBytes = used - BigInt(prior.rows[0].bytes);
      if (BigInt(q.usedBytes) + BigInt(q.reservedBytes) + newBytes > BigInt(q.maxBytes)) throw new Error('Photo batch exceeds remaining media quota.');

      const userRows = profiles.map(p => ({ id:p.id, fullName:p.name, email:p.email, mobileNumber:p.mobile, dateOfBirth:p.dob, passwordHash:null, tokenVersion:0, emailVerified:false, mobileVerified:false, googleSubject:null, is18PlusDeclared:true, ageDeclarationAt:now, accountStatus:'ACTIVE', isSynthetic:true, syntheticBatchId:BATCH, syntheticRefId:p.ref, deletionRequestedAt:null, deletionScheduledAt:null, createdAt:now, updatedAt:now }));
      await insertMany(client, 'User', ['id','fullName','email','mobileNumber','dateOfBirth','passwordHash','tokenVersion','emailVerified','mobileVerified','googleSubject','is18PlusDeclared','ageDeclarationAt','accountStatus','isSynthetic','syntheticBatchId','syntheticRefId','deletionRequestedAt','deletionScheduledAt','createdAt','updatedAt'], userRows,
        `("id") DO UPDATE SET "fullName"=EXCLUDED."fullName", "dateOfBirth"=EXCLUDED."dateOfBirth", "accountStatus"='ACTIVE', "updatedAt"=EXCLUDED."updatedAt" WHERE "User"."isSynthetic"=true AND "User"."syntheticBatchId"='${BATCH}'`);
      await insertMany(client, 'Profile', ['userId','displayName','genderIdentity','bio','selectedPrompt','completedAt','createdAt','updatedAt'], profiles.map(p=>({userId:p.id,displayName:p.name,genderIdentity:p.gender,bio:p.bio,selectedPrompt:p.prompt,completedAt:now,createdAt:now,updatedAt:now})), '("userId") DO UPDATE SET "displayName"=EXCLUDED."displayName", "genderIdentity"=EXCLUDED."genderIdentity", "bio"=EXCLUDED."bio", "selectedPrompt"=EXCLUDED."selectedPrompt", "completedAt"=EXCLUDED."completedAt", "updatedAt"=EXCLUDED."updatedAt"');

      const multi = (table, field, valuesFor) => insertMany(client, table, ['userId','value'], profiles.flatMap(p=>valuesFor(p).map(value=>({userId:p.id,value}))));
      await multi('ProfileMeetingPreference','value', p=>[p.meeting]);
      await multi('ProfileLanguage','value', p=>p.languages);
      await multi('ProfileInterest','value', p=>p.interests);
      await multi('ProfileLifestyle','value', p=>p.lifestyles);
      await multi('ProfileValue','value', p=>p.values);
      await multi('ProfileConversationStyle','value', p=>p.conversation);
      await insertMany(client, 'DatingIntentSelection', ['userId','intent','createdAt','updatedAt'], profiles.map(p=>({userId:p.id,intent:p.intent,createdAt:now,updatedAt:now})));
      await insertMany(client, 'DiscoveryModeSelection', ['userId','mode','createdAt','updatedAt'], profiles.map(p=>({userId:p.id,mode:p.mode,createdAt:now,updatedAt:now})));
      await insertMany(client, 'ProfileGeoLocation', ['userId','areaLabel','radiusKm','updatedAt'], profiles.map(p=>({userId:p.id,areaLabel:`${p.area}, ${p.city}`,radiusKm:p.radius,updatedAt:now})), '("userId") DO UPDATE SET "areaLabel"=EXCLUDED."areaLabel", "radiusKm"=EXCLUDED."radiusKm", "updatedAt"=EXCLUDED."updatedAt"');
      const locationValues = tuples(profiles.map(p=>({lon:p.lon,lat:p.lat,id:p.id})), ['lon','lat','id']);
      await client.query(`UPDATE "ProfileGeoLocation" AS target SET "location"=ST_SetSRID(ST_MakePoint(source.lon,source.lat),4326)::geography FROM (VALUES ${locationValues.sqlRows}) AS source(lon,lat,user_id) WHERE target."userId"=source.user_id::uuid`, locationValues.values);
      await insertMany(client, 'DiscoverySearchPreference', ['userId','areaLabel','radiusKm','updatedAt'], profiles.map(p=>({userId:p.id,areaLabel:`${p.area}, ${p.city}`,radiusKm:p.searchRadius,updatedAt:now})), '("userId") DO UPDATE SET "areaLabel"=EXCLUDED."areaLabel", "radiusKm"=EXCLUDED."radiusKm", "updatedAt"=EXCLUDED."updatedAt"');
      const searchLocations = tuples(profiles.map(p=>({lon:p.lon + (p.n % 2 === 0 ? 0.003 : -0.003),lat:p.lat + 0.003,id:p.id})), ['lon','lat','id']);
      await client.query(`UPDATE "DiscoverySearchPreference" AS target SET "location"=ST_SetSRID(ST_MakePoint(source.lon,source.lat),4326)::geography FROM (VALUES ${searchLocations.sqlRows}) AS source(lon,lat,user_id) WHERE target."userId"=source.user_id::uuid`, searchLocations.values);
      const photoRows = files.map(({profile:p,slot,bytes,dimensions})=>({id:slot.assetId,userId:p.id,type:'PROFILE_PHOTO',processingStatus:'READY',processingSlotAcquired:false,reservationId:null,thumbnailStorageKey:null,storageKey:slot.storageKey,originalSizeBytes:bytes,storedSizeBytes:bytes,mimeType:'image/webp',format:'webp',width:dimensions.width,height:dimensions.height,durationSeconds:null,uploadedAt:now,createdAt:now,updatedAt:now}));
      await insertMany(client, 'MediaAsset', ['id','userId','type','processingStatus','processingSlotAcquired','reservationId','thumbnailStorageKey','storageKey','originalSizeBytes','storedSizeBytes','mimeType','format','width','height','durationSeconds','uploadedAt','createdAt','updatedAt'], photoRows,
        `("id") DO UPDATE SET "processingStatus"='READY', "storageKey"=EXCLUDED."storageKey", "originalSizeBytes"=EXCLUDED."originalSizeBytes", "storedSizeBytes"=EXCLUDED."storedSizeBytes", "mimeType"=EXCLUDED."mimeType", "format"=EXCLUDED."format", "width"=EXCLUDED."width", "height"=EXCLUDED."height", "updatedAt"=EXCLUDED."updatedAt" WHERE "MediaAsset"."userId"=EXCLUDED."userId" AND "MediaAsset"."type"='PROFILE_PHOTO'`);
      await insertMany(client, 'ProfilePhoto', ['id','userId','assetId','position','isMain','createdAt'], profiles.flatMap(p=>p.photoSlots.map(slot=>({id:slot.profilePhotoId,userId:p.id,assetId:slot.assetId,position:slot.position,isMain:slot.isMain,createdAt:now}))), '("id") DO NOTHING');

      const verificationAssets = profiles.map(p=>({id:p.verificationAssetId,userId:p.id,type:'AGE_INTERVIEW_VIDEO',processingStatus:'READY',processingSlotAcquired:false,reservationId:null,thumbnailStorageKey:null,storageKey:p.verificationKey,originalSizeBytes:0,storedSizeBytes:0,mimeType:'video/mp4',format:'mp4',width:640,height:360,durationSeconds:1,uploadedAt:now,createdAt:now,updatedAt:now}));
      await insertMany(client, 'MediaAsset', ['id','userId','type','processingStatus','processingSlotAcquired','reservationId','thumbnailStorageKey','storageKey','originalSizeBytes','storedSizeBytes','mimeType','format','width','height','durationSeconds','uploadedAt','createdAt','updatedAt'], verificationAssets,
        `("id") DO UPDATE SET "processingStatus"='READY', "updatedAt"=EXCLUDED."updatedAt" WHERE "MediaAsset"."userId"=EXCLUDED."userId" AND "MediaAsset"."type"='AGE_INTERVIEW_VIDEO'`);
      await insertMany(client, 'VerificationSession', ['id','userId','challengeTokenHash','challengeInstructions','status','issuedAt','expiresAt','consumedAt','mediaAssetId','createdAt'], profiles.map(p=>({id:p.sessionId,userId:p.id,challengeTokenHash:digest(`${BATCH}:session:${p.ref}`),challengeInstructions:JSON.stringify({fixture:true,fixtureType:'discovery-eligibility',realEvidence:false}),status:'CONSUMED',issuedAt:now,expiresAt:now,consumedAt:now,mediaAssetId:p.verificationAssetId,createdAt:now})),
        `("id") DO UPDATE SET "status"='CONSUMED', "mediaAssetId"=EXCLUDED."mediaAssetId" WHERE "VerificationSession"."userId"=EXCLUDED."userId"`);
      await insertMany(client, 'HumanVerification', ['id','userId','mediaAssetId','mediaAssetType','mediaProcessingStatus','sessionId','status','provider','contentSha256','checks','reviewerUserId','reviewedAt','decisionReason','createdAt','updatedAt'], profiles.map(p=>({id:p.verificationId,userId:p.id,mediaAssetId:p.verificationAssetId,mediaAssetType:'AGE_INTERVIEW_VIDEO',mediaProcessingStatus:'READY',sessionId:p.sessionId,status:'VERIFIED',provider:'synthetic-fixture-v1',contentSha256:digest(`${BATCH}:fixture:${p.ref}`),checks:JSON.stringify({fixture:true,fixtureType:'discovery-eligibility',realEvidence:false,humanReviewed:false}),reviewerUserId:null,reviewedAt:null,decisionReason:'Synthetic discovery eligibility fixture; not real verification evidence.',createdAt:now,updatedAt:now})),
        `("id") DO UPDATE SET "status"='VERIFIED', "checks"=EXCLUDED."checks", "updatedAt"=EXCLUDED."updatedAt" WHERE "HumanVerification"."userId"=EXCLUDED."userId" AND "HumanVerification"."provider"='synthetic-fixture-v1'`);

      await client.query(`UPDATE "MediaStorageQuota" SET "usedBytes"="usedBytes"+$1 WHERE "id"=1`, [newBytes.toString()]);
      const verify = await client.query(`
        SELECT
          (SELECT count(*)::int FROM "User" WHERE "isSynthetic"=true AND "syntheticBatchId"=$1) AS total,
          (SELECT count(*)::int FROM "User" u JOIN "Profile" p ON p."userId"=u."id" WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1 AND p."genderIdentity"='Woman') AS women,
          (SELECT count(*)::int FROM "User" u JOIN "Profile" p ON p."userId"=u."id" WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1 AND p."genderIdentity"='Man') AS men,
          (SELECT count(DISTINCT "syntheticRefId")::int FROM "User" WHERE "isSynthetic"=true AND "syntheticBatchId"=$1) AS refs,
          (SELECT count(*)::int FROM "User" u JOIN "Profile" p ON p."userId"=u."id" WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1 AND p."completedAt" IS NOT NULL AND EXISTS (SELECT 1 FROM "ProfileMeetingPreference" mp WHERE mp."userId"=u."id") AND EXISTS (SELECT 1 FROM "ProfileLanguage" pl WHERE pl."userId"=u."id") AND EXISTS (SELECT 1 FROM "ProfileInterest" pi WHERE pi."userId"=u."id") AND EXISTS (SELECT 1 FROM "ProfileLifestyle" ls WHERE ls."userId"=u."id") AND EXISTS (SELECT 1 FROM "ProfileValue" v WHERE v."userId"=u."id") AND EXISTS (SELECT 1 FROM "ProfileConversationStyle" cs WHERE cs."userId"=u."id") AND EXISTS (SELECT 1 FROM "DatingIntentSelection" di WHERE di."userId"=u."id") AND EXISTS (SELECT 1 FROM "DiscoveryModeSelection" dm WHERE dm."userId"=u."id")) AS profiles_ready,
          (SELECT count(*)::int FROM "User" u JOIN "ProfileGeoLocation" l ON l."userId"=u."id" WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1 AND l."location" IS NOT NULL AND ST_IsValid(l."location"::geometry) AND ST_X(l."location"::geometry) BETWEEN -180 AND 180 AND ST_Y(l."location"::geometry) BETWEEN -90 AND 90) AS locations_ready,
          (SELECT count(*)::int FROM "User" u JOIN "DiscoverySearchPreference" s ON s."userId"=u."id" WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1 AND s."location" IS NOT NULL AND ST_IsValid(s."location"::geometry) AND s."radiusKm" IN (5,10,25,50,100)) AS search_preferences_ready,
          (SELECT count(*)::int FROM "User" u JOIN "Profile" p ON p."userId"=u."id" WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1 AND p."displayName" IS NOT NULL AND u."accountStatus"='ACTIVE' AND u."dateOfBirth"<=CURRENT_DATE - INTERVAL '18 years' AND p."completedAt" IS NOT NULL AND EXISTS (SELECT 1 FROM "HumanVerification" hv WHERE hv."userId"=u."id" AND hv."status"='VERIFIED' AND hv."mediaAssetType"='AGE_INTERVIEW_VIDEO' AND hv."mediaProcessingStatus"='READY') AND EXISTS (SELECT 1 FROM "ProfilePhoto" pp JOIN "MediaAsset" ma ON ma."id"=pp."assetId" WHERE pp."userId"=u."id" AND ma."type"='PROFILE_PHOTO' AND ma."processingStatus"='READY') AND NOT EXISTS (SELECT 1 FROM "ProfilePrivacySetting" ps WHERE ps."userId"=u."id" AND ps."undiscoverableEnabled"=true)) AS eligibility_ready,
          (SELECT count(*)::int FROM "User" u JOIN "ProfilePhoto" pp ON pp."userId"=u."id" AND pp."isMain"=true JOIN "MediaAsset" ma ON ma."id"=pp."assetId" AND ma."processingStatus"='READY' WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1) AS photos_ready,
          (SELECT count(*)::int FROM "User" u JOIN "ProfilePhoto" pp ON pp."userId"=u."id" JOIN "MediaAsset" ma ON ma."id"=pp."assetId" AND ma."processingStatus"='READY' WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1) AS ready_photo_count,
          (SELECT count(*)::int FROM "User" u JOIN "HumanVerification" hv ON hv."userId"=u."id" AND hv."provider"='synthetic-fixture-v1' AND hv."status"='VERIFIED' AND hv."mediaProcessingStatus"='READY' JOIN "VerificationSession" vs ON vs."id"=hv."sessionId" AND vs."userId"=u."id" AND vs."status"='CONSUMED' JOIN "MediaAsset" va ON va."id"=hv."mediaAssetId" AND va."userId"=u."id" AND va."type"='AGE_INTERVIEW_VIDEO' AND va."processingStatus"='READY' WHERE u."isSynthetic"=true AND u."syntheticBatchId"=$1) AS fixtures_ready
      `, [BATCH]);
      const result = verify.rows[0];
      if (result.total !== TOTAL || result.women !== 280 || result.men !== 220 || result.refs !== TOTAL || result.profiles_ready !== TOTAL || result.locations_ready !== TOTAL || result.search_preferences_ready !== TOTAL || result.eligibility_ready !== TOTAL || result.photos_ready !== TOTAL || result.ready_photo_count !== TOTAL * 3 || result.fixtures_ready !== TOTAL) throw new Error('Seed post-check failed; transaction will roll back.');
      const genuineAfter = await client.query(`SELECT md5(string_agg(concat_ws('|', u."id", u."accountStatus", u."tokenVersion", coalesce(hv."status"::text, ''), coalesce(hv."mediaProcessingStatus"::text, '')), ',' ORDER BY u."id", hv."id")) AS fingerprint FROM "User" u LEFT JOIN "HumanVerification" hv ON hv."userId" = u."id" WHERE u."isSynthetic" = false OR u."isSynthetic" IS NULL`);
      if (genuineAfter.rows[0].fingerprint !== genuineBefore.rows[0].fingerprint) throw new Error('Genuine-account integrity fingerprint changed; transaction will roll back.');
      await client.query('COMMIT');
      console.log(JSON.stringify({ seeded: result, genuineAccountFingerprintPreserved: true, note: 'No real verification provider was contacted; verification rows are explicitly synthetic fixtures.' }, null, 2));
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      await Promise.all(finalPaths.map(path => rm(path, { force: true }).catch(() => {})));
      throw error;
    } finally { client.release(); }
  } finally { await pool.end(); }
}

main().catch(error => {
  console.error(`Seed stopped: ${error.message}`);
  process.exitCode = 1;
});
