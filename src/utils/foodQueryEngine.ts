import type {
  FoodItem,
  FoodQueryMatch,
  FoodQueryResolution,
  FoodResolutionLayer,
  PreparationState,
} from '../types/calotrix.ts';
import generatedAliasesJson from '../data/foodAliases.generated.json' with { type: 'json' };

interface RawAliasRecord {
  foodId: string;
  alias: string;
  source?: string;
}

export interface FoodQueryOptions {
  limit?: number;
  recentFoodIds?: string[];
  recentQueries?: string[];
  preferredCategories?: string[];
  mealSlot?: string;
  learnedAliases?: Record<string, string>; // normalizedQuery -> canonical foodId (isolated from master foods)
  allowFuzzy?: boolean;
}

// ============================================================================
// Layer 1 & Layer 2 Dictionaries (English + Regional Phonetic + Unicode Scripts)
// ============================================================================

const ENGLISH_TYPO_FIXES: Record<string, string> = {
  chiken: 'chicken',
  chikn: 'chicken',
  chickn: 'chicken',
  panner: 'paneer',
  panir: 'paneer',
  pneer: 'paneer',
  yogart: 'yogurt',
  yoghurt: 'yogurt',
  yoghrt: 'yogurt',
  chappati: 'chapati',
  chapathi: 'chapati',
  chappathi: 'chapati',
  chapatti: 'chapati',
  biriyani: 'biryani',
  briyani: 'biryani',
  birani: 'biryani',
  omelet: 'omelette',
  omlette: 'omelette',
  omlet: 'omelette',
  brocoli: 'broccoli',
  brocolli: 'broccoli',
  spinch: 'spinach',
  avacado: 'avocado',
  avacodo: 'avocado',
  qunoa: 'quinoa',
  qinoa: 'quinoa',
  oates: 'oats',
  bannana: 'banana',
  tumeric: 'turmeric',
  almodns: 'almond',
  almods: 'almond',
  peanute: 'peanut',
  butterchicken: 'butter chicken',
  masaladosa: 'masala dosa',
  plaindosa: 'plain dosa',
  ragiball: 'ragi ball',
  ragimudde: 'ragi mudde',
  daal: 'dal',
  dhal: 'dal',
  dhaal: 'dal',
  rotti: 'roti',
  iddli: 'idli',
  idly: 'idli',
  dosai: 'dosa',
  thosai: 'dosa',
  sambar: 'sambar',
  sambhar: 'sambar',
  khichadi: 'khichdi',
  kichdi: 'khichdi',
  khichri: 'khichdi',
  parota: 'parotta',
  paratha: 'paratha',
  parantha: 'paratha',
  bhurjee: 'bhurji',
  bhujiya: 'bhujia',
};

const ENGLISH_SYNONYMS: Record<string, string> = {
  yogurt: 'curd',
  yoghurt: 'curd',
  'cottage cheese': 'paneer',
  flatbread: 'chapati',
  'indian bread': 'chapati',
  chickpea: 'chana',
  chickpeas: 'chana',
  garbanzo: 'chana',
  'kidney bean': 'rajma',
  'kidney beans': 'rajma',
  'pigeon pea': 'red gram',
  'green gram': 'moong',
  'black gram': 'urad',
  'finger millet': 'ragi',
  'pearl millet': 'bajra',
  sorghum: 'jowar',
  'clarified butter': 'ghee',
  okra: 'bhindi',
  ladyfinger: 'bhindi',
  eggplant: 'brinjal',
  aubergine: 'brinjal',
  'bitter gourd': 'karela',
  'bottle gourd': 'lauki',
  spinach: 'palak',
  buttermilk: 'chaas',
  'flattened rice': 'poha',
  'beaten rice': 'poha',
  'puffed rice': 'rice puffed',
  gram: 'dal',
  lentil: 'dal',
  lentils: 'dal',
};

// Direct canonical target IDs for high-frequency multilingual/regional phrases (isolated from DB)
const MULTILINGUAL_DIRECT_FOOD_MAP: Record<string, { foodId: string; language: string; boost?: number }> = {
  // Ragi ball (in-food-249)
  'ragi ball': { foodId: 'in-food-249', language: 'en', boost: 1.0 },
  'ragi mudde': { foodId: 'in-food-249', language: 'kn', boost: 0.99 },
  'ragi muddu': { foodId: 'in-food-249', language: 'kn', boost: 0.97 },
  'ragi muddae': { foodId: 'in-food-249', language: 'kn', boost: 0.96 },
  mudde: { foodId: 'in-food-249', language: 'kn', boost: 0.94 },
  'finger millet ball': { foodId: 'in-food-249', language: 'en', boost: 0.96 },
  'kali': { foodId: 'in-food-249', language: 'ta', boost: 0.9 },
  'ragi sangati': { foodId: 'in-food-249', language: 'te', boost: 0.96 },
  'ರಾಗಿ ಮುದ್ದೆ': { foodId: 'in-food-249', language: 'kn', boost: 0.99 },
  'ಮುದ್ದೆ': { foodId: 'in-food-249', language: 'kn', boost: 0.95 },
  'रागी मुड्डे': { foodId: 'in-food-249', language: 'hi', boost: 0.97 },
  'రాగి సంగటి': { foodId: 'in-food-249', language: 'te', boost: 0.97 },
  'கேழ்வரகு களி': { foodId: 'in-food-249', language: 'ta', boost: 0.97 },

  // Curd (sys-curd)
  curd: { foodId: 'sys-curd', language: 'en', boost: 1.0 },
  mosaru: { foodId: 'sys-curd', language: 'kn', boost: 0.99 },
  mosru: { foodId: 'sys-curd', language: 'kn', boost: 0.97 },
  dahi: { foodId: 'sys-curd', language: 'hi', boost: 0.99 },
  thayir: { foodId: 'sys-curd', language: 'ta', boost: 0.99 },
  thair: { foodId: 'sys-curd', language: 'ta', boost: 0.96 },
  tayir: { foodId: 'sys-curd', language: 'ta', boost: 0.97 },
  perugu: { foodId: 'sys-curd', language: 'te', boost: 0.99 },
  thairu: { foodId: 'sys-curd', language: 'ml', boost: 0.97 },
  doi: { foodId: 'sys-curd', language: 'bn', boost: 0.96 },
  'ಮೊಸರು': { foodId: 'sys-curd', language: 'kn', boost: 0.99 },
  'दही': { foodId: 'sys-curd', language: 'hi', boost: 0.99 },
  'தயிர்': { foodId: 'sys-curd', language: 'ta', boost: 0.99 },
  'పెరుగు': { foodId: 'sys-curd', language: 'te', boost: 0.99 },
  'തൈര്': { foodId: 'sys-curd', language: 'ml', boost: 0.98 },
  'দই': { foodId: 'sys-curd', language: 'bn', boost: 0.98 },

  // Chapati (sys-roti)
  chapati: { foodId: 'sys-roti', language: 'en', boost: 1.0 },
  chappati: { foodId: 'sys-roti', language: 'hi', boost: 0.99 },
  chapathi: { foodId: 'sys-roti', language: 'hi', boost: 0.99 },
  roti: { foodId: 'sys-roti', language: 'hi', boost: 0.96 },
  phulka: { foodId: 'sys-roti', language: 'hi', boost: 0.98 },
  fulka: { foodId: 'sys-roti', language: 'hi', boost: 0.96 },
  poli: { foodId: 'sys-roti', language: 'mr', boost: 0.92 },
  'ಚಪಾತಿ': { foodId: 'sys-roti', language: 'kn', boost: 0.99 },
  'रोटी': { foodId: 'sys-roti', language: 'hi', boost: 0.98 },
  'चपाती': { foodId: 'sys-roti', language: 'hi', boost: 0.99 },
  'சப்பாத்தி': { foodId: 'sys-roti', language: 'ta', boost: 0.99 },
  'చపాతీ': { foodId: 'sys-roti', language: 'te', boost: 0.99 },

  // Idli (in-food-216) & Idli Sambar (sys-idli)
  idli: { foodId: 'in-food-216', language: 'en', boost: 1.0 },
  idly: { foodId: 'in-food-216', language: 'ta', boost: 0.99 },
  iddli: { foodId: 'in-food-216', language: 'kn', boost: 0.97 },
  'ಇಡ್ಲಿ': { foodId: 'in-food-216', language: 'kn', boost: 0.99 },
  'इडली': { foodId: 'in-food-216', language: 'hi', boost: 0.99 },
  'இட்லி': { foodId: 'in-food-216', language: 'ta', boost: 0.99 },
  'ఇడ్లీ': { foodId: 'in-food-216', language: 'te', boost: 0.99 },
  'idli sambar': { foodId: 'sys-idli', language: 'en', boost: 0.99 },

  // Dosa variants (strictly separate!)
  'plain dosa': { foodId: 'in-food-221', language: 'en', boost: 1.0 },
  dosa: { foodId: 'in-food-221', language: 'en', boost: 0.96 },
  dose: { foodId: 'in-food-221', language: 'kn', boost: 0.97 },
  dosai: { foodId: 'in-food-221', language: 'ta', boost: 0.97 },
  'sada dosa': { foodId: 'in-food-221', language: 'hi', boost: 0.99 },
  'ದೋಸೆ': { foodId: 'in-food-221', language: 'kn', boost: 0.98 },
  'தோசை': { foodId: 'in-food-221', language: 'ta', boost: 0.98 },
  'దోశ': { foodId: 'in-food-221', language: 'te', boost: 0.98 },
  'डोसा': { foodId: 'in-food-221', language: 'hi', boost: 0.98 },
  'masala dosa': { foodId: 'in-food-222', language: 'en', boost: 1.0 },
  'masale dose': { foodId: 'in-food-222', language: 'kn', boost: 0.99 },
  'masal dosa': { foodId: 'in-food-222', language: 'ta', boost: 0.97 },
  'ಮಸಾಲೆ ದೋಸೆ': { foodId: 'in-food-222', language: 'kn', boost: 0.99 },
  'मसाला डोसा': { foodId: 'in-food-222', language: 'hi', boost: 0.99 },

  // Poha (sys-poha)
  poha: { foodId: 'sys-poha', language: 'hi', boost: 0.99 },
  'kanda poha': { foodId: 'sys-poha', language: 'mr', boost: 0.99 },
  'flattened rice poha': { foodId: 'sys-poha', language: 'en', boost: 1.0 },
  avalakki: { foodId: 'sys-poha', language: 'kn', boost: 0.98 },
  atukulu: { foodId: 'sys-poha', language: 'te', boost: 0.98 },
  aval: { foodId: 'sys-poha', language: 'ta', boost: 0.96 },
  pohe: { foodId: 'sys-poha', language: 'mr', boost: 0.98 },
  'ಅವಲಕ್ಕಿ': { foodId: 'sys-poha', language: 'kn', boost: 0.99 },
  'पोहा': { foodId: 'sys-poha', language: 'hi', boost: 0.99 },

  // Rice cooked (sys-rice)
  'steamed basmati rice': { foodId: 'sys-rice', language: 'en', boost: 1.0 },
  'cooked rice': { foodId: 'sys-rice', language: 'en', boost: 0.96 },
  anna: { foodId: 'sys-rice', language: 'kn', boost: 0.96 },
  chawal: { foodId: 'sys-rice', language: 'hi', boost: 0.97 },
  bhaat: { foodId: 'sys-rice', language: 'hi', boost: 0.96 },
  sadam: { foodId: 'sys-rice', language: 'ta', boost: 0.96 },
  annam: { foodId: 'sys-rice', language: 'te', boost: 0.96 },
  choru: { foodId: 'sys-rice', language: 'ml', boost: 0.95 },
  'ಅನ್ನ': { foodId: 'sys-rice', language: 'kn', boost: 0.98 },
  'चावल': { foodId: 'sys-rice', language: 'hi', boost: 0.98 },
  'சாதம்': { foodId: 'sys-rice', language: 'ta', boost: 0.98 },
  'అన్నం': { foodId: 'sys-rice', language: 'te', boost: 0.98 },

  // Dal / Toor dal tadka (sys-toor-dal)
  'toor dal tadka': { foodId: 'sys-toor-dal', language: 'en', boost: 1.0 },
  'toor dal': { foodId: 'sys-toor-dal', language: 'hi', boost: 0.97 },
  'arhar dal': { foodId: 'sys-toor-dal', language: 'hi', boost: 0.96 },
  bele: { foodId: 'sys-toor-dal', language: 'kn', boost: 0.93 },
  togaribele: { foodId: 'sys-toor-dal', language: 'kn', boost: 0.96 },
  pappu: { foodId: 'sys-toor-dal', language: 'te', boost: 0.95 },
  paruppu: { foodId: 'sys-toor-dal', language: 'ta', boost: 0.95 },
  'ಬೇಳೆ': { foodId: 'sys-toor-dal', language: 'kn', boost: 0.94 },
  'दाल': { foodId: 'sys-toor-dal', language: 'hi', boost: 0.94 },
  'పప్పు': { foodId: 'sys-toor-dal', language: 'te', boost: 0.95 },
  'பருப்பு': { foodId: 'sys-toor-dal', language: 'ta', boost: 0.95 },

  // Eggs (sys-eggs)
  'boiled egg': { foodId: 'sys-eggs', language: 'en', boost: 0.99 },
  'boiled eggs': { foodId: 'sys-eggs', language: 'en', boost: 1.0 },
  motte: { foodId: 'sys-eggs', language: 'kn', boost: 0.96 },
  anda: { foodId: 'sys-eggs', language: 'hi', boost: 0.96 },
  muttai: { foodId: 'sys-eggs', language: 'ta', boost: 0.96 },
  guddu: { foodId: 'sys-eggs', language: 'te', boost: 0.95 },
  kodiguddu: { foodId: 'sys-eggs', language: 'te', boost: 0.96 },
  'ಮೊಟ್ಟೆ': { foodId: 'sys-eggs', language: 'kn', boost: 0.97 },
  'अंडा': { foodId: 'sys-eggs', language: 'hi', boost: 0.97 },
  'முட்டை': { foodId: 'sys-eggs', language: 'ta', boost: 0.97 },
  'కోడిగుడ్డు': { foodId: 'sys-eggs', language: 'te', boost: 0.97 },

  // Banana (sys-banana)
  banana: { foodId: 'sys-banana', language: 'en', boost: 0.99 },
  kela: { foodId: 'sys-banana', language: 'hi', boost: 0.98 },
  balehannu: { foodId: 'sys-banana', language: 'kn', boost: 0.98 },
  vazhapazham: { foodId: 'sys-banana', language: 'ta', boost: 0.98 },
  aratipandu: { foodId: 'sys-banana', language: 'te', boost: 0.98 },
  'ಬಾಳೆಹಣ್ಣು': { foodId: 'sys-banana', language: 'kn', boost: 0.99 },
  'केला': { foodId: 'sys-banana', language: 'hi', boost: 0.99 },

  // South Indian / Karnataka / Milk / Ghee / Chicken / Paneer staples
  'akki roti': { foodId: 'in-food-048', language: 'kn', boost: 0.99 },
  'akki rotti': { foodId: 'in-food-048', language: 'kn', boost: 0.99 },
  'ಅಕ್ಕಿ ರೊಟ್ಟಿ': { foodId: 'in-food-048', language: 'kn', boost: 0.99 },
  'jolada rotti': { foodId: 'in-food-016', language: 'kn', boost: 0.99 },
  'jolada roti': { foodId: 'in-food-016', language: 'kn', boost: 0.99 },
  'jowar bhakri': { foodId: 'in-food-016', language: 'en', boost: 1.0 },
  'bisi bele bath': { foodId: 'in-food-064', language: 'kn', boost: 0.99 },
  'bisibelebath': { foodId: 'in-food-064', language: 'kn', boost: 0.98 },
  'ಬಿಸಿ ಬೇಳೆ ಬಾತ್': { foodId: 'in-food-064', language: 'kn', boost: 0.99 },
  upma: { foodId: 'in-food-251', language: 'en', boost: 0.97 },
  uppittu: { foodId: 'in-food-251', language: 'kn', boost: 0.98 },
  uppit: { foodId: 'in-food-251', language: 'kn', boost: 0.98 },
  'ಉಪ್ಪಿಟ್ಟು': { foodId: 'in-food-251', language: 'kn', boost: 0.98 },
  pesarattu: { foodId: 'in-food-118', language: 'te', boost: 0.99 },
  pesaratu: { foodId: 'in-food-118', language: 'te', boost: 0.98 },
  'పెసరట్టు': { foodId: 'in-food-118', language: 'te', boost: 0.99 },
  puliyogare: { foodId: 'in-food-061', language: 'kn', boost: 0.99 },
  pulihora: { foodId: 'in-food-061', language: 'te', boost: 0.99 },
  chitranna: { foodId: 'in-food-060', language: 'kn', boost: 0.99 },
  'lemon rice': { foodId: 'in-food-060', language: 'en', boost: 0.99 },
  'curd rice': { foodId: 'in-food-059', language: 'en', boost: 0.99 },
  mosaranna: { foodId: 'in-food-059', language: 'kn', boost: 0.98 },
  'thayir sadam': { foodId: 'in-food-059', language: 'ta', boost: 0.98 },
  perugannam: { foodId: 'in-food-059', language: 'te', boost: 0.98 },
  haalu: { foodId: 'ifct-l002', language: 'kn', boost: 0.96 },
  doodh: { foodId: 'ifct-l002', language: 'hi', boost: 0.96 },
  paal: { foodId: 'ifct-l002', language: 'ta', boost: 0.96 },
  palu: { foodId: 'ifct-l002', language: 'te', boost: 0.96 },
  'ಹಾಲು': { foodId: 'ifct-l002', language: 'kn', boost: 0.97 },
  'दूध': { foodId: 'ifct-l002', language: 'hi', boost: 0.97 },
  chaas: { foodId: 'in-food-363', language: 'hi', boost: 0.98 },
  buttermilk: { foodId: 'in-food-375', language: 'en', boost: 0.97 },
  majjige: { foodId: 'in-food-363', language: 'kn', boost: 0.98 },
  majjiga: { foodId: 'in-food-363', language: 'te', boost: 0.98 },
  'neer mor': { foodId: 'in-food-363', language: 'ta', boost: 0.98 },
  tuppa: { foodId: 'in-food-480', language: 'kn', boost: 0.98 },
  neyyi: { foodId: 'in-food-480', language: 'te', boost: 0.98 },
  ghee: { foodId: 'in-food-480', language: 'en', boost: 0.99 },
  rajma: { foodId: 'in-food-098', language: 'hi', boost: 0.97 },
  'palak paneer': { foodId: 'in-food-124', language: 'hi', boost: 0.99 },
  saaru: { foodId: 'in-food-243', language: 'kn', boost: 0.96 },
  rasam: { foodId: 'in-food-243', language: 'ta', boost: 0.97 },
  sambar: { foodId: 'in-food-241', language: 'ta', boost: 0.97 },
  sambhar: { foodId: 'in-food-241', language: 'hi', boost: 0.97 },
};

// Token-level regional-to-English bridge (for multi-word queries like "koli curry" or "motte roast")
const REGIONAL_TOKEN_MAP: Record<string, string> = {
  mosaru: 'curd',
  dahi: 'curd',
  thayir: 'curd',
  perugu: 'curd',
  thairu: 'curd',
  mudde: 'ball',
  ragi: 'ragi',
  rotti: 'roti',
  chappati: 'chapati',
  chapathi: 'chapati',
  phulka: 'chapati',
  koli: 'chicken',
  murgh: 'chicken',
  kozhi: 'chicken',
  kodi: 'chicken',
  motte: 'egg',
  anda: 'egg',
  muttai: 'egg',
  guddu: 'egg',
  kodiguddu: 'egg',
  anna: 'rice',
  chawal: 'rice',
  bhaat: 'rice',
  sadam: 'rice',
  annam: 'rice',
  bele: 'dal',
  pappu: 'dal',
  paruppu: 'dal',
  aloo: 'potato',
  batata: 'potato',
  palak: 'spinach',
  soppu: 'spinach',
  keerai: 'spinach',
  haalu: 'milk',
  doodh: 'milk',
  paal: 'milk',
  palu: 'milk',
  tuppa: 'ghee',
  neyyi: 'ghee',
  kela: 'banana',
  balehannu: 'banana',
  seb: 'apple',
  badam: 'almond',
  kaju: 'cashew',
  pista: 'pistachio',
  akhrot: 'walnut',
  moongfali: 'peanut',
  shenga: 'peanut',
  avalakki: 'poha',
  atukulu: 'poha',
  chana: 'chickpea',
  rajma: 'kidney bean',
  paneer: 'paneer',
  panir: 'paneer',
  panner: 'paneer',
  dose: 'dosa',
  dosai: 'dosa',
  uppittu: 'upma',
  uppit: 'upma',
  majjige: 'buttermilk',
  majjiga: 'buttermilk',
  chaas: 'buttermilk',
  saaru: 'rasam',
  huli: 'sambar',
  palya: 'sabzi',
  poriyal: 'sabzi',
  bhaji: 'sabzi',
};

// Unicode script token/phrase replacements
const UNICODE_PHRASE_MAP: Array<[RegExp, string]> = [
  [/ರಾಗಿ\s*ಮುದ್ದೆ/g, 'ragi mudde'],
  [/ಮುದ್ದೆ/g, 'mudde'],
  [/ಮೊಸರು/g, 'mosaru curd'],
  [/ಅಕ್ಕಿ\s*ರೊಟ್ಟಿ/g, 'akki roti'],
  [/ಬಿಸಿ\s*ಬೇಳೆ\s*ಬಾತ್/g, 'bisi bele bath'],
  [/ಚಿತ್ರಾನ್ನ/g, 'chitranna lemon rice'],
  [/ಪುಳಿಯೋಗರೆ/g, 'puliyogare tamarind rice'],
  [/ಮಸಾಲೆ\s*ದೋಸೆ/g, 'masala dosa'],
  [/ದೋಸೆ/g, 'plain dosa'],
  [/ಇಡ್ಲಿ/g, 'idli'],
  [/ಚಪಾತಿ/g, 'chapati'],
  [/ರೊಟ್ಟಿ/g, 'roti'],
  [/ಅನ್ನ/g, 'cooked rice'],
  [/ಬೇಳೆ/g, 'dal'],
  [/ಸಾಂಬಾರ್/g, 'sambar'],
  [/ಅವಲಕ್ಕಿ/g, 'flattened rice poha'],
  [/ಮೊಟ್ಟೆ/g, 'boiled egg'],
  [/ಕೋಳಿ/g, 'chicken'],
  [/ಹಾಲು/g, 'milk'],
  [/ತುಪ್ಪ/g, 'ghee'],
  [/ಬಾಳೆಹಣ್ಣು/g, 'banana'],
  [/ಉಪ್ಪಿಟ್ಟು/g, 'upma'],
  [/ದही|दही/g, 'dahi curd'],
  [/रोटी/g, 'chapati'],
  [/चपाती/g, 'chapati'],
  [/चावल/g, 'cooked rice'],
  [/दाल/g, 'dal'],
  [/पनीर/g, 'paneer'],
  [/अंडा|अंडे/g, 'egg'],
  [/केला/g, 'banana'],
  [/दूध/g, 'milk'],
  [/पोहा/g, 'flattened rice poha'],
  [/इडली/g, 'idli'],
  [/मसाला\s*डोसा/g, 'masala dosa'],
  [/डोसा/g, 'plain dosa'],
  [/चिकन/g, 'chicken'],
  [/सेब/g, 'apple'],
  [/खीरा/g, 'cucumber'],
  [/राजमा/g, 'rajma'],
  [/छोले/g, 'chole'],
  [/घी/g, 'ghee'],
  [/தயிர்/g, 'thayir curd'],
  [/சாதம்/g, 'cooked rice'],
  [/சப்பாத்தி/g, 'chapati'],
  [/தோசை/g, 'plain dosa'],
  [/இட்லி/g, 'idli'],
  [/சாம்பார்/g, 'sambar'],
  [/ரசம்/g, 'rasam'],
  [/பருப்பு/g, 'dal'],
  [/முட்டை/g, 'egg'],
  [/கோழி/g, 'chicken'],
  [/பால்/g, 'milk'],
  [/பெరుగు|పెరుగు/g, 'perugu curd'],
  [/అన్నం/g, 'cooked rice'],
  [/చపాతీ/g, 'chapati'],
  [/దోశ/g, 'plain dosa'],
  [/ఇడ్లీ/g, 'idli'],
  [/పప్పు/g, 'dal'],
  [/కోడిగుడ్డు/g, 'egg'],
  [/పెసరట్టు/g, 'pesarattu'],
  [/రాగి\s*సంగటి/g, 'ragi ball'],
  [/పాలు/g, 'milk'],
  [/തൈര്/g, 'curd'],
  [/দই/g, 'curd'],
  [/ভাত/g, 'cooked rice'],
  [/ডাল/g, 'dal'],
];

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'with', 'and', 'in', 'on', 'style', 'homemade',
  'home', 'indian', 'fresh', 'prepared', 'bowl', 'plate', 'cup', 'piece',
  'pieces', 'serving', 'katori', 'glass', 'gm', 'g', 'ml', 'kcal',
]);

// Modifiers that change dish identity (must be protected!)
const DISH_MODIFIER_WORDS = new Set([
  'masala', 'plain', 'sada', 'ghee', 'rava', 'set', 'butter', 'garlic',
  'cheese', 'paneer', 'chicken', 'mutton', 'egg', 'fish', 'prawn', 'veg',
  'vegetable', 'aloo', 'gobi', 'palak', 'methi', 'onion', 'tomato', 'lemon',
  'coconut', 'tamarind', 'brown', 'white', 'black', 'green', 'red', 'yellow',
  'moong', 'toor', 'masoor', 'urad', 'chana', 'rajma', 'chole', 'ragi',
  'jowar', 'bajra', 'oats', 'wheat', 'quinoa', 'akki', 'besan', 'sattu',
  'raw', 'cooked', 'boiled', 'fried', 'steamed', 'grilled', 'tandoori',
  'roasted', 'dry', 'low', 'skim', 'toned', 'full', 'sweet', 'salted',
  'makhani', 'kadai', 'bhurji', 'tikka', 'biryani', 'pulao', 'khichdi',
  'paratha', 'naan', 'poori', 'kulcha', 'uttapam', 'vada', 'appam', 'puttu',
  'pesarattu', 'chilla', 'poha', 'upma', 'pongal', 'sambar', 'rasam',
  'chutney', 'raita', 'lassi', 'chaas', 'chai', 'coffee',
]);

// Bare ambiguous words where blindly picking one item can mislead if no context exists
const AMBIGUOUS_BARE_QUERIES = new Set([
  'muddu',
  'roti',
  'curry',
  'bhaji',
  'sweet',
  'salad',
  'soup',
  'roll',
  'sandwich',
  'shake',
]);

// ============================================================================
// Layer 1 & 2 Text Normalization + Phonetic Skeleton Helpers
// ============================================================================

export function stripQuantityPrefix(raw: string): { cleanText: string; parsedQuantity?: number; parsedUnit?: string } {
  const s = (raw || '').trim();
  const match = s.match(
    /^(\d+(?:\.\d+)?)\s*(g|gm|grams?|ml|bowl|bowls|katori|katoris|cup|cups|glass|glasses|piece|pieces|pcs|roti|rotis|chapati|chapatis|idli|idlis|dosa|dosas|egg|eggs|tbsp|tsp|scoop|scoops|slice|slices)?\s+(?:of\s+)?(.+)$/i
  );
  if (match && match[3] && match[3].trim().length >= 2) {
    return {
      cleanText: match[3].trim(),
      parsedQuantity: Number(match[1]),
      parsedUnit: match[2]?.toLowerCase(),
    };
  }
  return { cleanText: s };
}

export function transliterateUnicodeScripts(input: string): { text: string; hadUnicodeScript: boolean } {
  let out = (input || '').trim();
  const hasIndic = /[\u0900-\u0D7F]/.test(out);
  if (!hasIndic) return { text: out, hadUnicodeScript: false };

  for (const [pattern, replacement] of UNICODE_PHRASE_MAP) {
    out = out.replace(pattern, ` ${replacement} `);
  }
  return { text: out.replace(/\s+/g, ' ').trim(), hadUnicodeScript: true };
}

export function singularizeWord(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('oes') && w.length > 4) return w.slice(0, -2);
  if (/(?:ss|us|is)$/.test(w)) return w;
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function normalizeEnglishFoodQuery(raw: string): string {
  const { text: scriptResolved } = transliterateUnicodeScripts(raw);
  const { cleanText } = stripQuantityPrefix(scriptResolved);
  let text = cleanText
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[()[\]{},./\\|_+*~`'"!?;:]+/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';

  const words = text.split(' ').map((word) => {
    const fixed = ENGLISH_TYPO_FIXES[word] || word;
    const sing = singularizeWord(fixed);
    return ENGLISH_TYPO_FIXES[sing] || sing;
  });

  text = words.join(' ').trim();
  for (const [syn, target] of Object.entries(ENGLISH_SYNONYMS)) {
    if (text === syn) {
      return target;
    }
    if (text.includes(` ${syn} `) || text.startsWith(`${syn} `) || text.endsWith(` ${syn}`)) {
      text = text.replace(new RegExp(`\\b${syn}\\b`, 'g'), target);
    }
  }
  return text.replace(/\s+/g, ' ').trim();
}

export function phoneticSkeleton(input: string): string {
  const clean = (input || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();
  if (!clean) return '';

  return clean
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      let s = word
        .replace(/aa+/g, 'a')
        .replace(/ee+|ii+/g, 'i')
        .replace(/oo+|uu+/g, 'u')
        .replace(/ph/g, 'f')
        .replace(/bh/g, 'b')
        .replace(/dh/g, 'd')
        .replace(/gh/g, 'g')
        .replace(/jh/g, 'j')
        .replace(/kh/g, 'k')
        .replace(/th/g, 't')
        .replace(/sh/g, 's')
        .replace(/zh/g, 'l')
        .replace(/w/g, 'v')
        .replace(/z/g, 'j')
        .replace(/(.)\1+/g, '$1');
      // Soften final vowel variation in transliterated regional nouns (mudde/muddu -> mudd -> mud)
      if (s.length >= 4 && /[aeiou]$/.test(s)) {
        s = s.slice(0, -1);
      }
      // Drop medial vowels for consonant-anchor matching when long enough
      if (s.length >= 4) {
        s = s[0] + s.slice(1).replace(/[aeiou]/g, '');
      }
      return s;
    })
    .join(' ');
}

const DL_ROW0 = new Int32Array(128);
const DL_ROW1 = new Int32Array(128);
const DL_ROW2 = new Int32Array(128);

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (m < 127 && n < 127) {
    let prev2 = DL_ROW0;
    let prev = DL_ROW1;
    let curr = DL_ROW2;
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      const ai = a.charCodeAt(i - 1);
      const aiPrev = i > 1 ? a.charCodeAt(i - 2) : -1;
      for (let j = 1; j <= n; j++) {
        const bj = b.charCodeAt(j - 1);
        const cost = ai === bj ? 0 : 1;
        let best = prev[j] + 1;
        const ins = curr[j - 1] + 1;
        if (ins < best) best = ins;
        const sub = prev[j - 1] + cost;
        if (sub < best) best = sub;
        if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && aiPrev === bj) {
          const trans = prev2[j - 2] + cost;
          if (trans < best) best = trans;
        }
        curr[j] = best;
      }
      const tmp = prev2;
      prev2 = prev;
      prev = curr;
      curr = tmp;
    }
    return prev[n];
  }
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + cost);
      }
    }
  }
  return dp[m][n];
}

function similarityRatio(a: string, b: string, minThreshold = 0): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  if (minThreshold > 0) {
    const maxAllowedDist = Math.floor((1 - minThreshold) * maxLen);
    if (Math.abs(a.length - b.length) > maxAllowedDist) return 0;
  }
  return Math.max(0, 1 - damerauLevenshtein(a, b) / maxLen);
}

// ============================================================================
// Fast In-Memory Search Index (<50ms for 2,180+ foods)
// ============================================================================

interface IndexedFoodEntry {
  idx: number;
  food: FoodItem;
  normName: string;
  tokens: string[];
  tokenSet: Set<string>;
  skeleton: string;
  skeletonTokens: string[];
  aliasesNorm: string[];
  aliasSkeletons: string[];
  prepState: PreparationState;
  sourcePriority: number;
}

interface BuiltFoodIndex {
  size: number;
  signature: string;
  entries: IndexedFoodEntry[];
  byId: Map<string, IndexedFoodEntry>;
  aliasesByFoodId: Map<string, string[]>;
  tokenInverted: Map<string, number[]>;
}

const SOURCE_PRIORITY_MAP: Record<string, number> = {
  'Calothrix Curated': 1.0,
  'IFCT 2017': 0.96,
  INDB: 0.94,
  'UK CoFID': 0.88,
  USDA: 0.87,
};

let cachedIndex: BuiltFoodIndex | null = null;

function buildGlobalAliasLookup(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const rows = generatedAliasesJson as RawAliasRecord[];
  for (const row of rows) {
    if (!row?.foodId || !row?.alias) continue;
    const norm = normalizeEnglishFoodQuery(row.alias);
    if (!norm) continue;
    const arr = map.get(row.foodId) || [];
    if (!arr.includes(norm)) arr.push(norm);
    map.set(row.foodId, arr);
  }
  for (const [alias, meta] of Object.entries(MULTILINGUAL_DIRECT_FOOD_MAP)) {
    const norm = normalizeEnglishFoodQuery(alias);
    const arr = map.get(meta.foodId) || [];
    if (norm && !arr.includes(norm)) arr.push(norm);
    map.set(meta.foodId, arr);
  }
  return map;
}

const GLOBAL_ALIASES_BY_FOOD = buildGlobalAliasLookup();

function inferPrepStateFast(food: FoodItem): PreparationState {
  if (food.preparationState) return food.preparationState;
  const n = food.name.toLowerCase();
  if (/\b(raw|uncooked|fresh)\b/.test(n)) return 'raw';
  if (/\b(dry|flour|powder|atta|besan|seeds?)\b/.test(n)) return 'dry';
  if (/\b(cooked|boiled|steamed|fried|roasted|grilled|tadka|masala|curry|sabzi|dosa|idli|chapati|roti|biryani|pulao|khichdi|upma|poha|omelette|bhurji)\b/.test(n)) {
    return 'cooked';
  }
  return 'ready';
}

function getOrBuildIndex(foods: FoodItem[]): BuiltFoodIndex {
  const sig = `${foods.length}:${foods[0]?.id || ''}:${foods[foods.length - 1]?.id || ''}`;
  if (cachedIndex && cachedIndex.signature === sig) {
    return cachedIndex;
  }

  const entries: IndexedFoodEntry[] = [];
  const byId = new Map<string, IndexedFoodEntry>();
  const tokenInverted = new Map<string, number[]>();

  foods.forEach((food, idx) => {
    const normName = normalizeEnglishFoodQuery(food.name);
    const tokens = normName.split(' ').filter((w) => w.length > 0 && !STOP_WORDS.has(w));
    const aliasesNorm = [...(GLOBAL_ALIASES_BY_FOOD.get(food.id) || [])];
    const descNorm = food.description ? normalizeEnglishFoodQuery(food.description) : '';
    const extraAliases = aliasesNorm.flatMap((a) => a.split(' ').filter((w) => w.length >= 3));
    const indexTerms = new Set([...tokens, ...extraAliases, ...(descNorm ? descNorm.split(' ').filter((w) => w.length >= 4) : [])]);

    for (const term of indexTerms) {
      const list = tokenInverted.get(term) || [];
      list.push(idx);
      tokenInverted.set(term, list);
    }

    const entry: IndexedFoodEntry = {
      idx,
      food,
      normName,
      tokens,
      tokenSet: new Set(tokens),
      skeleton: phoneticSkeleton(normName),
      skeletonTokens: tokens.map((t) => phoneticSkeleton(t)),
      aliasesNorm,
      aliasSkeletons: aliasesNorm.map((a) => phoneticSkeleton(a)),
      prepState: inferPrepStateFast(food),
      sourcePriority:
        food.ownerId !== 'system'
          ? 1.02
          : SOURCE_PRIORITY_MAP[food.source || ''] ?? (food.verified ? 0.95 : 0.85),
    };
    entries.push(entry);
    byId.set(food.id, entry);
  });

  cachedIndex = {
    size: foods.length,
    signature: sig,
    entries,
    byId,
    aliasesByFoodId: GLOBAL_ALIASES_BY_FOOD,
    tokenInverted,
  };
  return cachedIndex;
}

// ============================================================================
// Context & Modifier Analysis
// ============================================================================

function detectDesiredPrepState(normQuery: string): PreparationState | null {
  if (/\b(raw|uncooked)\b/.test(normQuery)) return 'raw';
  if (/\b(dry|flour|powder|seeds?)\b/.test(normQuery)) return 'dry';
  if (/\b(cooked|boiled|steamed|fried|roasted|grilled|tadka|curry)\b/.test(normQuery)) return 'cooked';
  return null;
}

function hasRagiOrSouthIndianContext(options?: FoodQueryOptions): boolean {
  const recentQ = (options?.recentQueries || []).join(' ').toLowerCase();
  const cats = (options?.preferredCategories || []).join(' ').toLowerCase();
  if (/ragi|saaru|sambar|karnataka|millet|huli|south indian/.test(`${recentQ} ${cats}`)) {
    return true;
  }
  const recentIds = options?.recentFoodIds || [];
  return recentIds.some((id) => id === 'in-food-249' || id === 'in-food-018' || id === 'ifct-a010');
}

function expandRegionalTokens(normQuery: string): string {
  const words = normQuery.split(' ').filter(Boolean);
  const mapped = words.map((w) => REGIONAL_TOKEN_MAP[w] || w);
  return mapped.join(' ').trim();
}

// ============================================================================
// Main 5-Layer Deterministic Query Understanding Engine
// ============================================================================

export function resolveFoodQueryDeterministic(
  rawQuery: string,
  foods: FoodItem[],
  options?: FoodQueryOptions
): FoodQueryResolution {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const limit = Math.max(1, Math.min(50, options?.limit ?? 15));
  const rawTrimmed = (rawQuery || '').trim();

  if (!rawTrimmed) {
    return {
      rawQuery,
      normalizedQuery: '',
      expandedQuery: '',
      matches: [],
      topMatch: null,
      bestMatch: null,
      confidence: 0,
      ambiguous: false,
      needsClarification: false,
      shouldInvokeAi: false,
      unresolved: false,
      latencyMs: 0,
    };
  }

  const index = getOrBuildIndex(foods);
  const { text: scriptConverted, hadUnicodeScript } = transliterateUnicodeScripts(rawTrimmed);
  const normQuery = normalizeEnglishFoodQuery(scriptConverted);
  const regionalExpanded = expandRegionalTokens(normQuery);
  const effectiveQuery = regionalExpanded || normQuery;
  const querySkeleton = phoneticSkeleton(normQuery);
  const desiredPrep = detectDesiredPrepState(normQuery);
  const recentSet = new Set(options?.recentFoodIds || []);
  const prefCatSet = new Set((options?.preferredCategories || []).map((c) => c.toLowerCase()));
  const southIndianCtx = hasRagiOrSouthIndianContext(options);

  const rawLower = rawTrimmed.toLowerCase().replace(/\s+/g, ' ').trim();
  const queryTokens = effectiveQuery.split(' ').filter((w) => w.length > 0 && !STOP_WORDS.has(w));
  const modifierTokens = queryTokens.filter((t) => DISH_MODIFIER_WORDS.has(t));

  // Fast Check: Ambiguous bare token like "muddu" without ragi/South Indian context
  if (AMBIGUOUS_BARE_QUERIES.has(rawLower) || AMBIGUOUS_BARE_QUERIES.has(normQuery)) {
    if (normQuery === 'muddu' && !southIndianCtx) {
      const ragiEntry = index.byId.get('in-food-249');
      const ragiAlt = index.byId.get('ifct-a010');
      const candidates: FoodQueryMatch[] = [];
      if (ragiEntry) {
        candidates.push({
          food: ragiEntry.food,
          score: 0.64,
          layer: 'phonetic_transliteration',
          matchedVia: 'Did you mean Ragi ball (ragi mudde)?',
          reasons: ['Short regional term "muddu" is ambiguous without dish context'],
        });
      }
      if (ragiAlt) {
        candidates.push({
          food: ragiAlt.food,
          score: 0.48,
          layer: 'context_match',
          matchedVia: 'Ragi grain (finger millet, raw)',
          reasons: ['Finger millet ingredient alternative'],
        });
      }
      const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt);
      return {
        rawQuery,
        normalizedQuery: normQuery,
        expandedQuery: effectiveQuery,
        matches: candidates,
        topMatch: null,
        bestMatch: null,
        confidence: candidates[0]?.score ?? 0,
        ambiguous: true,
        needsClarification: true,
        clarificationPrompt: 'Did you mean "Ragi ball" (ragi mudde) or another dish?',
        shouldInvokeAi: true,
        unresolved: false,
        latencyMs: elapsed,
      };
    }
  }

  // Layer 5 Learned Alias Check (user/session confirmed mappings isolated from DB)
  const learnedFoodId = options?.learnedAliases?.[normQuery] || options?.learnedAliases?.[rawLower];
  const learnedEntry = learnedFoodId ? index.byId.get(learnedFoodId) : undefined;

  // Layer 2 Direct Multilingual Map Check
  const directHit =
    MULTILINGUAL_DIRECT_FOOD_MAP[rawLower] ||
    MULTILINGUAL_DIRECT_FOOD_MAP[normQuery] ||
    MULTILINGUAL_DIRECT_FOOD_MAP[scriptConverted.toLowerCase()];

  const candidateScores = new Map<number, { score: number; layer: FoodResolutionLayer; via: string; reasons: string[] }>();

  const registerScore = (
    idx: number,
    score: number,
    layer: FoodResolutionLayer,
    via: string,
    reason: string
  ) => {
    const existing = candidateScores.get(idx);
    if (!existing || score > existing.score) {
      const reasons = existing ? [...existing.reasons] : [];
      if (reason && !reasons.includes(reason)) reasons.unshift(reason);
      candidateScores.set(idx, { score, layer, via, reasons: reasons.slice(0, 4) });
    } else if (reason && !existing.reasons.includes(reason)) {
      existing.reasons.push(reason);
    }
  };

  // Pre-seed learned & direct multilingual hit
  if (learnedEntry) {
    registerScore(learnedEntry.idx, 0.99, 'learned_alias', normQuery, 'Previously confirmed query mapping');
  }

  if (directHit) {
    const directEntry = index.byId.get(directHit.foodId);
    if (directEntry) {
      const layer: FoodResolutionLayer =
        hadUnicodeScript || directHit.language !== 'en'
          ? 'phonetic_transliteration'
          : 'exact_canonical';
      registerScore(
        directEntry.idx,
        directHit.boost ?? 0.96,
        layer,
        rawLower,
        hadUnicodeScript
          ? `Transliterated ${directHit.language.toUpperCase()} script match`
          : `Canonical ${directHit.language.toUpperCase()} dish mapping`
      );
    }
  }

  // Gather candidate indices quickly via inverted index
  const scanIndices = new Set<number>();
  for (const t of queryTokens) {
    const exactList = index.tokenInverted.get(t);
    if (exactList) {
      for (const i of exactList) scanIndices.add(i);
    }
  }
  for (const t of normQuery.split(' ')) {
    if (!t) continue;
    const exactList = index.tokenInverted.get(t);
    if (exactList) {
      for (const i of exactList) scanIndices.add(i);
    }
  }

  // Only perform full 2,180-item phonetic Levenshtein sweep when inverted-index/direct hits are insufficient
  const hasDirectStrongHit = Boolean(directHit || learnedEntry) && scanIndices.size >= 1;
  const runFuzzySweep = options?.allowFuzzy !== false && !hasDirectStrongHit && scanIndices.size < 12;

  const evaluateEntry = (entry: IndexedFoodEntry, enableFuzzy: boolean) => {
    const idx = entry.idx;
    let bestScore = 0;
    let bestLayer: FoodResolutionLayer = 'english_normalized';
    let bestVia = entry.food.name;
    const reasons: string[] = [];

    // 1. Exact canonical English name match
    if (entry.normName === normQuery || entry.normName === effectiveQuery) {
      bestScore = Math.max(bestScore, 1.0);
      bestLayer = 'exact_canonical';
      bestVia = entry.food.name;
      reasons.push('Exact English canonical match');
    }

    // 2. Exact isolated alias match
    if (bestScore < 0.99 && (entry.aliasesNorm.includes(normQuery) || entry.aliasesNorm.includes(effectiveQuery))) {
      bestScore = Math.max(bestScore, 0.96);
      bestLayer = 'phonetic_transliteration';
      bestVia = normQuery;
      reasons.push('Matched isolated regional/phonetic alias');
    }

    // 3. Phrase containment (both canonical name & aliases)
    if (bestScore < 0.94 && effectiveQuery.length >= 3) {
      if (entry.normName.startsWith(effectiveQuery)) {
        bestScore = Math.max(bestScore, 0.89);
        bestLayer = 'english_normalized';
        reasons.push('Starts with normalized query');
      } else if (entry.normName.includes(effectiveQuery)) {
        // Penalize long derivative names slightly if query is short (e.g., "idli" vs "Rava Idli" / "Steamed Idli & Sambar")
        const lengthPenalty = Math.min(0.18, Math.max(0, (entry.tokens.length - queryTokens.length) * 0.05));
        bestScore = Math.max(bestScore, 0.85 - lengthPenalty);
        bestLayer = 'english_normalized';
        reasons.push('Contains query phrase');
      } else if (entry.aliasesNorm.some((a) => a.includes(effectiveQuery) || effectiveQuery.includes(a))) {
        bestScore = Math.max(bestScore, 0.86);
        bestLayer = 'phonetic_transliteration';
        reasons.push('Partial regional alias match');
      }
    }

    // 4. Token overlap + Modifier Protection (Layer 3)
    if (queryTokens.length > 0 && bestScore < 0.95) {
      let matchedTokenWeight = 0;
      let missingModifiers = 0;

      for (const qt of queryTokens) {
        if (entry.tokenSet.has(qt)) {
          matchedTokenWeight += DISH_MODIFIER_WORDS.has(qt) ? 1.25 : 1.0;
        } else if (entry.tokens.some((et) => (qt.length >= 4 && et.startsWith(qt)) || (et.length >= 4 && qt.startsWith(et)))) {
          matchedTokenWeight += 0.8;
        } else if (entry.aliasesNorm.some((a) => a.split(' ').includes(qt))) {
          matchedTokenWeight += 0.88;
        } else if (DISH_MODIFIER_WORDS.has(qt)) {
          missingModifiers += 1;
        }
      }

      const maxWeight = queryTokens.reduce((s, t) => s + (DISH_MODIFIER_WORDS.has(t) ? 1.25 : 1.0), 0);
      if (matchedTokenWeight > 0) {
        const recall = matchedTokenWeight / Math.max(1, maxWeight);
        const precision = matchedTokenWeight / Math.max(1, entry.tokens.length);
        let tokenScore = recall * 0.65 + precision * 0.25;

        // Modifier protection: "masala dosa" must NEVER comfortably match "plain dosa"
        if (missingModifiers > 0) {
          tokenScore -= missingModifiers * 0.28;
        }
        // Extra word penalty so "Plain dosa" doesn't lose to "Masala dosa" on bare "dosa"
        const extraCandidateModifiers = entry.tokens.filter(
          (t) => DISH_MODIFIER_WORDS.has(t) && !queryTokens.includes(t) && t !== 'plain' && t !== 'steamed'
        ).length;
        if (extraCandidateModifiers > 0 && modifierTokens.length === 0) {
          tokenScore -= Math.min(0.16, extraCandidateModifiers * 0.06);
        }

        if (tokenScore > bestScore) {
          bestScore = tokenScore;
          bestLayer = 'context_match';
          reasons.push(missingModifiers === 0 ? 'Token + modifier match' : 'Partial ingredient/dish overlap');
        }
      }
    }

    // 5. Phonetic skeleton & fuzzy edit distance fallback (Layer 2)
    if (enableFuzzy && bestScore < 0.72 && querySkeleton.length >= 3) {
      let phoneticBest = similarityRatio(querySkeleton, entry.skeleton, 0.78);
      for (const as of entry.aliasSkeletons) {
        if (as.length >= 3) {
          const s = similarityRatio(querySkeleton, as, 0.78);
          if (s > phoneticBest) phoneticBest = s;
        }
      }
      // Single-word phonetic check against food tokens
      if (queryTokens.length === 1 && querySkeleton.length >= 3) {
        for (const st of entry.skeletonTokens) {
          if (st.length >= 3) {
            const s = similarityRatio(querySkeleton, st, 0.85) * 0.92;
            if (s > phoneticBest) phoneticBest = s;
          }
        }
      }

      // Guardrail: reject weak edit matches so "laptop" / "asdfghj" NEVER false-positive!
      if (phoneticBest >= 0.78) {
        const scaledPhonetic = Math.min(0.84, phoneticBest * 0.86);
        if (scaledPhonetic > bestScore) {
          bestScore = scaledPhonetic;
          bestLayer = 'phonetic_transliteration';
          reasons.push(`Phonetic similarity (${Math.round(phoneticBest * 100)}%)`);
        }
      }
    }

    if (bestScore < 0.42) return;

    // Layer 3 Context & Source Priority Adjustments
    let adjustedScore = bestScore;

    // Preparation state alignment (raw vs cooked)
    if (desiredPrep) {
      if (entry.prepState === desiredPrep) {
        adjustedScore += 0.06;
        reasons.push(`Matches ${desiredPrep} state`);
      } else if (
        (desiredPrep === 'raw' && entry.prepState === 'cooked') ||
        (desiredPrep === 'cooked' && entry.prepState === 'raw')
      ) {
        adjustedScore -= 0.14;
      }
    } else if (entry.prepState === 'cooked' || entry.prepState === 'ready') {
      // Unspecified meal searches slightly prefer ready-to-eat dishes over raw grains
      adjustedScore += 0.025;
    }

    // Recent user foods / preferred category boost
    if (recentSet.has(entry.food.id)) {
      adjustedScore += 0.05;
      reasons.push('Recently logged');
    }
    if (entry.food.category && prefCatSet.has(entry.food.category.toLowerCase())) {
      adjustedScore += 0.04;
      reasons.push('Preferred category');
    }
    if (southIndianCtx && /south indian|karnataka/i.test(`${entry.food.category || ''} ${entry.food.brand || ''}`)) {
      adjustedScore += 0.04;
      reasons.push('South Indian search context');
    }

    // Verified / primary dataset boost
    adjustedScore = Math.min(1, adjustedScore * (0.94 + entry.sourcePriority * 0.06));
    if (entry.food.verified) adjustedScore = Math.min(1, adjustedScore + 0.02);

    registerScore(idx, Number(adjustedScore.toFixed(4)), bestLayer, bestVia, reasons[0] || 'Matched catalog');
  };

  if (runFuzzySweep) {
    for (let i = 0; i < index.entries.length; i++) {
      evaluateEntry(index.entries[i], true);
    }
  } else {
    for (const idx of scanIndices) {
      evaluateEntry(index.entries[idx], options?.allowFuzzy !== false);
    }
  }

  const ranked: FoodQueryMatch[] = Array.from(candidateScores.entries())
    .map(([idx, info]) => ({
      food: index.entries[idx].food,
      score: info.score,
      layer: info.layer,
      matchedVia: info.via,
      reasons: info.reasons,
    }))
    .sort((a, b) => {
      if (Math.abs(b.score - a.score) > 0.015) return b.score - a.score;
      if (a.food.verified !== b.food.verified) return a.food.verified ? -1 : 1;
      return a.food.name.length - b.food.name.length;
    })
    .slice(0, limit);

  const top = ranked[0] || null;
  const second = ranked[1] || null;
  const closeTie = Boolean(top && second && top.score < 0.88 && top.score - second.score < 0.05);
  const lowConfidence = Boolean(top && top.score < 0.72);
  const unresolved = ranked.length === 0 || (top !== null && top.score < 0.5);
  const ambiguous = closeTie || (lowConfidence && ranked.length >= 2);
  const shouldInvokeAi = unresolved || ambiguous || (top !== null && top.score < 0.74);

  const elapsed = Math.max(
    1,
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
  );

  return {
    rawQuery,
    normalizedQuery: normQuery,
    expandedQuery: effectiveQuery,
    matches: ranked,
    topMatch: unresolved ? null : top,
    bestMatch: unresolved ? null : top,
    confidence: unresolved ? 0 : (top?.score ?? 0),
    resolutionLayer: top?.layer,
    ambiguous,
    needsClarification: ambiguous && !unresolved,
    ...(ambiguous && top
      ? {
          clarificationPrompt: `Did you mean ${ranked
            .slice(0, 3)
            .map((m) => `"${m.food.name}"`)
            .join(', ')}?`,
        }
      : {}),
    shouldInvokeAi,
    unresolved,
    latencyMs: elapsed,
  };
}

export function searchCanonicalFoods(
  rawQuery: string,
  foods: FoodItem[],
  options?: FoodQueryOptions
): FoodItem[] {
  if (!rawQuery.trim()) return foods;
  return resolveFoodQueryDeterministic(rawQuery, foods, {
    limit: options?.limit ?? 60,
    ...options,
  }).matches.map((m) => m.food);
}

export function buildCandidateShortlistForAi(
  rawQuery: string,
  foods: FoodItem[],
  limit = 18
): Array<{ id: string; name: string; category: string; preparationState: string; caloriesPer100g: number }> {
  const det = resolveFoodQueryDeterministic(rawQuery, foods, { limit, allowFuzzy: true });
  const shortlist = det.matches.map((m) => m.food);
  // Pad with popular verified Indian staples if shortlist is sparse
  if (shortlist.length < Math.min(limit, 12)) {
    const seen = new Set(shortlist.map((f) => f.id));
    for (const f of foods) {
      if (f.verified && !seen.has(f.id)) {
        shortlist.push(f);
        seen.add(f.id);
      }
      if (shortlist.length >= limit) break;
    }
  }
  return shortlist.slice(0, limit).map((f) => ({
    id: f.id,
    name: f.name,
    category: f.category || 'General',
    preparationState: f.preparationState || 'ready',
    caloriesPer100g: f.per100g?.calories ?? f.calories,
  }));
}
