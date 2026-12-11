#!/usr/bin/env python3
"""
Calothrix English-Only Canonical Food Catalog & Validation Pipeline
Ingests:
  1. IFCT 2017 (ICMR-NIN)
  2. INDB (Indian Nutrient Databank)
  3. UK CoFID (UK Food Composition Table)
  4. USDA FCT (US Food Composition Table)
  5. Curated Indian Dishes (src/data/indianFoods.ts)

Outputs:
  - src/data/canonicalFoods.generated.json  (100% standardized English canonical foods)
  - src/data/foodAliases.generated.json     (isolated multilingual/phonetic/regional alias index)
  - src/data/catalogStats.generated.json    (validation & reconciliation report)
  - supabase/seed/canonical_foods_seed.sql  (idempotent SQL upsert seed for Supabase)
"""

import csv
import json
import os
import re
import zipfile
import xml.etree.ElementTree as ET
from collections import defaultdict

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ASSETS_DIR = os.path.join(ROOT, "public", "assets", "aistudio")

IFCT_PATH = os.path.join(ASSETS_DIR, "IFCT2017_proximate_master_filled_f0b84a25.csv")
INDB_PATH = os.path.join(ASSETS_DIR, "INDB_65f91911.csv")
UK_PATH = os.path.join(ASSETS_DIR, "UK_fct_729b3e5b.csv")
US_PATH = os.path.join(ASSETS_DIR, "US_fct_29748f1d.csv")
CURATED_TS_PATH = os.path.join(ROOT, "src", "data", "indianFoods.ts")

OUT_FOODS = os.path.join(ROOT, "src", "data", "canonicalFoods.generated.json")
OUT_ALIASES = os.path.join(ROOT, "src", "data", "foodAliases.generated.json")
OUT_STATS = os.path.join(ROOT, "src", "data", "catalogStats.generated.json")
OUT_SQL = os.path.join(ROOT, "supabase", "seed", "canonical_foods_seed.sql")

# Explicit canonical overrides required by Calothrix spec (single canonical English name per food)
CANONICAL_OVERRIDES = {
    "in-food-249": {
        "name": "Ragi ball",
        "description": "Steamed finger millet ball (traditional South Indian staple)",
        "category": "South Indian",
        "foodState": "cooked",
        "aliases": [
            "ragi mudde", "ragi muddu", "mudde", "muddu", "finger millet ball",
            "ragi ball", "mudde ragi", "ರಾಗಿ ಮುದ್ದೆ", "ಮುದ್ದೆ", "रागी मुद्दे"
        ],
    },
    "sys-curd": {
        "name": "Curd",
        "description": "Homemade plain fermented dairy curd (yogurt)",
        "category": "Dairy",
        "foodState": "ready",
        "aliases": [
            "curd", "homemade curd", "dahi", "mosaru", "thayir", "perugu", "tayir",
            "plain curd", "fresh curd", "yogurt", "yoghurt", "plain yogurt", "set curd",
            "ಮೊಸರು", "दही", "தயிர்", "పెరుగు", "തൈര്"
        ],
    },
    "sys-roti": {
        "name": "Chapati",
        "description": "Whole wheat dry-cooked Indian flatbread (phulka / roti)",
        "category": "Breads",
        "foodState": "cooked",
        "aliases": [
            "chapati", "chapathi", "chappati", "chappathi", "roti", "phulka", "fulka",
            "whole wheat roti", "whole wheat chapati", "atta roti", "wheat roti", "tawa roti",
            "ಚಪಾತಿ", "ರೊಟ್ಟಿ", "रोटी", "चपाती", "फुल्का", "सपाती", "சப்பாத்தி"
        ],
    },
    "in-food-216": {
        "name": "Idli",
        "description": "Steamed fermented rice and black gram savory cake",
        "category": "South Indian",
        "foodState": "cooked",
        "aliases": [
            "idli", "idly", "iddli", "steamed idli", "plain idli", "plain steamed idli",
            "rice idli", "soft idli", "ಇಡ್ಲಿ", "इडली", "இட்லி", "ఇడ్లీ"
        ],
    },
    "sys-poha": {
        "name": "Flattened rice poha",
        "description": "Tempered flattened rice breakfast dish with onion and spices",
        "category": "Breakfast",
        "foodState": "cooked",
        "aliases": [
            "poha", "kanda poha", "avalakki", "aval", "atukulu", "chivda", "pohe",
            "onion poha", "flattened rice", "beaten rice", "ಅವಲಕ್ಕಿ", "पोहा", "अवलक्की"
        ],
    },
    "sys-toor-dal": {
        "name": "Toor dal tadka",
        "description": "Tempered cooked split pigeon pea lentil curry",
        "category": "Dal & Legumes",
        "foodState": "cooked",
        "aliases": [
            "toor dal", "tuvar dal", "arhar dal", "toor dal tadka", "yellow dal",
            "tadka dal", "dal fry", "bele saaru", "tovve", "paruppu", "pappu",
            "ತೊಗರಿ ಬೇಳೆ", "तूर दाल", "अरहर दाल", "दाल"
        ],
    },
    "sys-rice": {
        "name": "Steamed basmati rice (cooked)",
        "description": "Cooked plain long-grain white basmati rice",
        "category": "Grains & Rice",
        "foodState": "cooked",
        "aliases": [
            "steamed rice", "cooked rice", "white rice", "basmati rice", "plain rice",
            "anna", "annam", "bhaat", "chawal", "sadam", "choru",
            "ಅನ್ನ", "भात", "चावल", "சாதம்", "అన్నం"
        ],
    },
    "in-food-221": {
        "name": "Plain dosa",
        "description": "Thin crispy fermented rice and lentil crepe",
        "category": "South Indian",
        "foodState": "cooked",
        "aliases": [
            "plain dosa", "sada dosa", "dose", "dosai", "dosa", "crispy dosa",
            "ದೋಸೆ", "ಸಾದಾ ದೋಸೆ", "डोसा", "தோசை", "దోశ"
        ],
    },
    "in-food-222": {
        "name": "Masala dosa",
        "description": "Crispy fermented rice crepe filled with spiced potato masala",
        "category": "South Indian",
        "foodState": "cooked",
        "aliases": [
            "masala dosa", "masala dose", "masale dose", "masala dosai", "aloo dosa",
            "ಮಸಾಲೆ ದೋಸೆ", "मसाला डोसा", "மசாலா தோசை"
        ],
    },
}

# English preparation/portion/style words kept when inside parentheses
KEEP_PREP_PARENS = {
    "raw", "cooked", "boiled", "steamed", "roasted", "dry roasted", "grilled",
    "baked", "fried", "toasted", "salted", "unsalted", "sweetened", "unsweetened",
    "plain", "dry", "fresh", "dried", "ripe", "unripe", "whole", "low fat",
    "low-fat", "full fat", "skim", "toned", "with skin", "without skin", "skinless",
    "drained", "canned", "frozen", "powder", "flour", "homemade", "restaurant",
    "with fresh juices", "with squashes", "with milk", "with water", "with sugar",
    "without sugar", "air fried", "herb", "soft", "firm", "white", "brown", "black",
    "red", "green", "yellow", "peeled", "unpeeled", "shelled", "crushed", "minced",
    "medium", "small", "large", "breast", "low oil", "no oil", "spicy", "sweet",
    "sweet-tangy", "salted", "light mayo", "pan seared", "stir-fried", "cracked wheat",
    "broken wheat", "finger millet", "pearl millet", "red lentil", "kidney beans",
    "black chickpeas", "chickpea", "black-eyed peas", "green moong", "sweet corn",
    "fox nuts", "bottle gourd", "ridge gourd", "bitter gourd", "cabbage peas",
    "butter fruit", "flatbread", "yogurt", "dark chocolate", "vanilla", "strawberry",
    "20g", "30g", "100g", "half", "full",
}

REGIONAL_HINT_WORDS = {
    "chai", "lassi", "dahi", "mosaru", "thayir", "perugu", "saadam", "sadam",
    "annam", "bhaat", "chawal", "mudde", "muddu", "roti", "chapati", "phulka",
    "puri", "poori", "paratha", "parantha", "bhalla", "vada", "vadas", "panna",
    "zeere", "jeere", "pani", "kele", "aam", "ananas", "narangi", "meethi",
    "ande", "kheere", "tamatar", "moongfali", "gajar", "seb", "matar", "aloo",
    "aur", "ke", "ka", "ki", "suji", "rava", "besan", "sattu", "channa", "chana",
    "puranpoli", "pesarattu", "chitranna", "puliyogare", "thakkali", "nei",
    "choru", "daddojanam", "bhaji", "pakora", "sabzi", "tadka", "bhuna", "daliya",
    "ghee", "malai", "paneer", "makhan", "shrikhand", "mishti", "doi", "kheer",
    "payasam", "halwa", "ladoo", "barfi", "garam", "thanda", "tiffin", "masala",
}

def load_xlsx_rows(path):
    with zipfile.ZipFile(path) as z:
        ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        strings = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall(".//s:si", ns):
                strings.append("".join(t.text or "" for t in si.findall(".//s:t", ns)))
        sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
        raw_rows = []
        for row in sheet.findall(".//s:row", ns):
            rdict = {}
            for c in row.findall("s:c", ns):
                ref = re.sub(r"[0-9]+", "", c.attrib.get("r", ""))
                t = c.attrib.get("t")
                v = c.find("s:v", ns)
                if v is not None and v.text is not None:
                    val = strings[int(v.text)] if t == "s" else v.text
                else:
                    val = ""
                rdict[ref] = val
            raw_rows.append(rdict)
        if not raw_rows:
            return []
        headers = raw_rows[0]
        out = []
        for r in raw_rows[1:]:
            row_obj = {headers[k]: r.get(k, "") for k in headers if headers.get(k)}
            if any(str(v).strip() for v in row_obj.values()):
                out.append(row_obj)
        return out

def parse_num(val, allow_trace=True):
    if val is None:
        return None
    s = str(val).strip()
    if not s or s.upper() in ("N", "NA", "N/A", "NULL", "-", "--"):
        return None
    if allow_trace and s.lower() in ("tr", "trace"):
        return 0.0
    try:
        num = float(s)
        if num != num:  # NaN
            return None
        return num
    except ValueError:
        return None

def to_clean_english_sentence_case(name):
    s = re.sub(r"\s+", " ", str(name or "").strip())
    # Strip non-ASCII characters strictly from canonical names
    s = s.encode("ascii", "ignore").decode("ascii")
    s = re.sub(r"\s+", " ", s).strip(" ,;-/")
    if not s:
        return ""
    if s.isupper():
        s = s.lower().capitalize()
    else:
        s = s[0].upper() + s[1:]
    return s

def split_canonical_and_aliases(raw_name, source):
    """
    Separates English canonical name from botanical Latin names and regional/Hinglish parenthetical aliases.
    Returns (canonical_name, scientific_name, extracted_aliases[])
    """
    aliases = []
    scientific_name = None
    work = re.sub(r"\s+", " ", str(raw_name or "").strip())

    # If IFCT, parenthetical at end is usually Latin scientific name e.g. (Eleusine coracana)
    if source == "IFCT 2017":
        parens = re.findall(r"\(([^)]+)\)", work)
        for p in parens:
            p_clean = p.strip()
            if p_clean:
                # Binomial Latin names start with Capital + lowercase genus/species
                if re.match(r"^[A-Z][a-z]+(\s+[a-z][a-z\-]+)+$", p_clean):
                    scientific_name = p_clean
                    aliases.append(p_clean.lower())
                    work = work.replace(f"({p})", "").strip()
                else:
                    aliases.extend([x.strip().lower() for x in re.split(r"[/,;]", p_clean) if x.strip()])
                    work = work.replace(f"({p})", "").strip()
    else:
        # Handle nested parens first then outer parens
        for _ in range(3):
            m = re.search(r"\(([^()]+)\)", work)
            if not m:
                break
            inner = m.group(1).strip()
            inner_l = inner.lower()
            tokens = re.findall(r"[a-z]+", inner_l)
            has_regional = any(t in REGIONAL_HINT_WORDS for t in tokens)
            # Keep genuine English preparation/size/part descriptors when not regional synonyms
            is_english_qual = (not has_regional) and (
                inner_l in KEEP_PREP_PARENS
                or any(inner_l.startswith(k) for k in ("with ", "without ", "low ", "in ", "no ", "home ", "pan ", "air ", "dry ", "full ", "half "))
                or "/" not in inner_l and len(tokens) <= 4 and all(
                    t in KEEP_PREP_PARENS or t in {"oil", "fat", "milk", "water", "sugar", "style", "fresh", "fried", "baked", "roast", "paste", "puree", "fillet", "sliced", "chopped", "cubed", "grated", "whole", "skim", "toned", "double", "single", "homemade", "home", "street", "cafe", "indian", "asian", "north", "south", "indo", "chinese", "herb", "light", "mayo", "protein", "cheese", "butter", "cream", "unsalted", "salted", "medium", "small", "large", "breast", "thigh", "egg", "eggs", "slices", "piece", "pieces", "pcs", "scoop"}
                    for t in tokens
                )
            )
            if is_english_qual:
                work = work[:m.start()] + "[" + inner + "]" + work[m.end():]
            else:
                for part in re.split(r"[/,;]", inner):
                    p_norm = part.strip().lower()
                    if p_norm and len(p_norm) >= 2:
                        aliases.append(p_norm)
                work = (work[:m.start()] + " " + work[m.end():]).strip()
        work = work.replace("[", "(").replace("]", ")")

    # Handle slash-separated bilingual aliases like "Chapati/Roti", "Kulith / Horse Gram Curry"
    if "/" in work and source in ("INDB", "Calothrix Curated"):
        parts = [p.strip() for p in work.split("/") if p.strip()]
        if len(parts) == 2:
            # Prefer cleaner/more standard English term
            p0, p1 = parts[0], parts[1]
            if p0.lower() in ("chapati", "plain dosa", "idli", "curd"):
                work = p0
                aliases.append(p1.lower())
            elif re.search(r"\b(curry|salad|soup|porridge|milk|rice|bread|juice|tea|coffee|fish|chicken)\b", p1.lower()) and not re.search(r"\b(curry|salad|soup|porridge|milk|rice|bread|juice|tea|coffee|fish|chicken)\b", p0.lower()):
                work = p1
                aliases.append(p0.lower())
            else:
                work = p0
                aliases.append(p1.lower())

    work = re.sub(r"\s+", " ", work).strip(" ,;-/")
    # Special canonical mappings for standardized English DB
    wl = work.lower()
    if wl in ("ragi mudde", "ragi ball"):
        work = "Ragi ball"
        aliases.extend(["ragi mudde", "ragi muddu", "mudde", "muddu", "finger millet ball"])
    elif wl in ("homemade curd", "dahi", "mosaru", "curd"):
        work = "Curd"
        aliases.extend(["dahi", "mosaru", "thayir", "perugu", "yogurt", "yoghurt"])
    elif wl == "ragi" and source == "IFCT 2017":
        work = "Ragi grain (finger millet, raw)"
        aliases.extend(["ragi", "finger millet", "nachni", "ragi raw"])
    elif wl == "chapati":
        work = "Chapati"
        aliases.extend(["roti", "phulka", "chapathi", "chappati"])
    elif wl == "idli":
        work = "Idli"
        aliases.extend(["idly", "iddli", "steamed idli"])
    elif wl == "dahi vadas" or wl == "dahi vadas/dahi bhalla":
        work = "Lentil fritters in yogurt (Dahi vada)"
        # Wait keep clean English without regional parens!
        work = "Lentil fritters in spiced curd"
        aliases.extend(["dahi vada", "dahi bhalla", "mosaru vade", "thayir vadai"])

    canonical = to_clean_english_sentence_case(work)
    return canonical, scientific_name, list(dict.fromkeys([a for a in aliases if a and a != canonical.lower()]))

def map_category(raw_cat, name, source):
    n = name.lower()
    rc = (raw_cat or "").strip()
    if rc and source == "Calothrix Curated":
        return rc
    if rc:
        rc_l = rc.lower()
        if "cereal" in rc_l or "millet" in rc_l:
            return "Grains & Rice"
        if "legume" in rc_l or "dal" in rc_l:
            return "Dal & Legumes"
        if "milk" in rc_l:
            return "Dairy"
        if "egg" in rc_l:
            return "Protein"
        if "fish" in rc_l or "mollusk" in rc_l or "shellfish" in rc_l:
            return "Seafood"
        if "poultry" in rc_l or "meat" in rc_l:
            return "High Protein"
        if "fruit" in rc_l:
            return "Fruit"
        if "vegetable" in rc_l or "root" in rc_l or "mushroom" in rc_l:
            return "Vegetables & Sabzis"
        if "nut" in rc_l:
            return "Nuts & Seeds"
        if "sugar" in rc_l:
            return "Sweets"
        if "condiment" in rc_l or "spice" in rc_l:
            return "Oils & Condiments"

    if re.search(r"\b(roti|chapati|paratha|naan|bhakri|bread|toast|pav|thepla|kulcha|puri|bhatura|parotta)\b", n):
        return "Breads"
    if re.search(r"\b(dosa|idli|uttapam|vada|pongal|sambar|rasam|upma|appam|puttu|ragi ball|pesarattu)\b", n):
        return "South Indian"
    if re.search(r"\b(tea|chai|coffee|juice|shake|smoothie|drink|sherbet|panna|water|lassi|chaas|buttermilk)\b", n):
        return "Dairy" if re.search(r"\b(lassi|chaas|buttermilk|milkshake)\b", n) else "Beverages"
    if re.search(r"\b(curd|yogurt|milk|cheese|paneer|butter|ghee|cream|malai|raita)\b", n):
        return "Paneer & Veg Curries" if "paneer" in n and re.search(r"curry|masala|palak|matar|kadai|tikka|bhurji|shahi", n) else "Dairy"
    if re.search(r"\b(chicken|mutton|lamb|goat|beef|pork|turkey|duck|meat|egg)\b", n):
        return "Protein" if "egg" in n else "High Protein"
    if re.search(r"\b(fish|prawn|shrimp|crab|salmon|tuna|rohu|mackerel|sardine|squid)\b", n):
        return "Seafood"
    if re.search(r"\b(dal|lentil|rajma|chana|chole|chickpea|bean|moong|urad|masoor|toor|soya)\b", n):
        return "Dal & Legumes"
    if re.search(r"\b(rice|pulao|biryani|khichdi|millet|quinoa|oats|daliya|wheat|barley|flour)\b", n):
        return "Grains & Rice"
    if re.search(r"\b(almond|walnut|cashew|peanut|seed|chia|flax|sesame|pistachio)\b", n):
        return "Nuts & Seeds"
    if re.search(r"\b(apple|banana|mango|orange|grape|papaya|guava|berry|melon|pear|fruit)\b", n):
        return "Fruit"
    if re.search(r"\b(cake|halwa|ladoo|laddu|barfi|jalebi|gulab|kheer|payasam|candy|jam|biscuit|cookie|chocolate|ice cream)\b", n):
        return "Sweets"
    if re.search(r"\b(sandwich|samosa|pakora|chaat|cutlet|roll|momos|burger|pizza|fries|namkeen|bhujia)\b", n):
        return "Snacks"
    if re.search(r"\b(oil|vinegar|chutney|pickle|sauce|dip|spice|seasoning)\b", n):
        return "Oils & Condiments"
    if re.search(r"\b(salad|sabzi|curry|soup|spinach|potato|tomato|carrot|onion|broccoli|cabbage|peas|cauliflower|bhindi|gourd)\b", n):
        return "Vegetables & Sabzis"
    return "General"

def infer_food_state(name, raw_state=""):
    rs = (raw_state or "").lower().strip()
    n = name.lower()
    if rs in ("raw", "fresh", "fresh;tender", "tender", "ripe"):
        return "raw"
    if rs in ("dry", "dried"):
        return "dry"
    if rs in ("boiled", "roasted", "puffed", "parboiled", "cooked"):
        return "cooked"
    if re.search(r"\b(raw|fresh|uncooked)\b", n):
        return "raw"
    if re.search(r"\b(dry|dried|flour|powder|atta|besan|seed|seeds|spice)\b", n):
        return "dry"
    if re.search(r"\b(cooked|boiled|steamed|roasted|fried|grilled|baked|toasted|curry|dal|roti|chapati|dosa|idli|rice|soup|khichdi|biryani|pulao|sabzi|omelette|bhurji|ball)\b", n):
        return "cooked"
    return "ready"

def validate_record(kcal, p, c, f, fiber, water=None, ash=None, source=""):
    """
    Validates nutrition record per 100g.
    Returns (status, reason) where status in {'verified', 'pending_validation', 'needs_review', 'rejected'}
    """
    if kcal is None or p is None or c is None or f is None:
        return "rejected", "missing_core_macronutrients"
    if kcal < 0 or p < 0 or c < 0 or f < 0 or (fiber is not None and fiber < 0):
        return "rejected", "negative_nutrition_value"
    if p > 100 or c > 100 or f > 100 or kcal > 950:
        return "rejected", "exceeds_physical_100g_bounds"
    if kcal == 0 and p == 0 and c == 0 and f == 0:
        # Plain tea/water/infused water may genuinely be ~0-5 kcal, vinegar/water
        return "needs_review", "zero_macro_profile"

    fib = fiber if fiber is not None else 0.0
    if p + c + f > 105.0:
        return "rejected", "macronutrient_sum_exceeds_105g"
    if water is not None and ash is not None and (p + c + f + water + ash) > 106.0:
        return "needs_review", "proximate_sum_over_106g"

    # Atwater consistency: check both available-carb formula and total-carb formula
    atwater_total = 4.0 * p + 4.0 * c + 9.0 * f
    atwater_avail = 4.0 * p + 4.0 * max(0.0, c - fib) + 9.0 * f + 2.0 * fib
    atwater_ifct = 4.0 * p + 4.0 * c + 9.0 * f + 2.0 * fib
    min_diff = min(
        abs(kcal - atwater_total),
        abs(kcal - atwater_avail),
        abs(kcal - atwater_ifct),
    )
    tolerance = max(25.0, 0.25 * max(kcal, 1.0))

    if min_diff <= tolerance:
        if source == "Calothrix Curated":
            return "verified", "validated_atwater_curated"
        return "verified", "validated_atwater"
    if min_diff <= max(45.0, 0.45 * max(kcal, 1.0)):
        return "needs_review", f"energy_variance_{round(min_diff)}kcal"
    return "needs_review", f"high_energy_variance_{round(min_diff)}kcal"

def slugify_dedup_key(name, food_state, category):
    n = re.sub(r"[^a-z0-9\s]", " ", name.lower())
    n = re.sub(r"\s+", " ", n).strip()
    return f"{n}__{food_state}"

def derive_indb_measures(row, kcal_100, category):
    measures = []
    unit_raw = str(row.get("servings_unit") or "").strip()
    unit_kcal = parse_num(row.get("unit_serving_energy_kcal"), allow_trace=False)
    if unit_raw and unit_kcal and kcal_100 and kcal_100 > 1:
        grams = round((unit_kcal / kcal_100) * 100)
        if 3 <= grams <= 1000:
            clean_unit = re.sub(r"\s+", " ", unit_raw.lower()).strip()
            measures.append({"label": f"1 {clean_unit} ({grams} g)", "grams": grams})
    return measures

def build_default_measures(primary_label, primary_grams, category, food_state, extra_measures=None):
    out = []
    seen = set()
    def add(lbl, g):
        if not lbl or g <= 0:
            return
        k = f"{lbl.lower()}_{round(g)}"
        if k not in seen:
            seen.add(k)
            out.append({"label": lbl, "grams": round(g)})

    if primary_label and primary_grams:
        add(primary_label, primary_grams)
    if extra_measures:
        for m in extra_measures:
            add(m["label"], m["grams"])

    if category in ("Dal & Legumes", "Paneer & Veg Curries", "Vegetables & Sabzis", "Grains & Rice"):
        if food_state in ("raw", "dry"):
            add("50 g", 50)
            add("100 g", 100)
        else:
            add("1 small katori (100 g)", 100)
            add("1 katori (150 g)", 150)
            add("1 large katori (200 g)", 200)
            add("1 bowl (220 g)", 220)
    elif category in ("Dairy", "Beverages"):
        add("1 cup (180 ml)", 180)
        add("1 glass (250 ml)", 250)
        add("100 ml", 100)
    elif category in ("Oils & Condiments", "Nuts & Seeds"):
        add("1 tsp (5 g)", 5)
        add("1 tbsp (15 g)", 15)
        add("1 handful (28 g)", 28)
    elif category in ("Breads", "South Indian"):
        if not out:
            add("1 piece (60 g)", 60)
            add("2 pieces (120 g)", 120)

    add("50 g", 50)
    add("100 g", 100)
    return out[:6]

def build_description(name, category, source, food_state):
    return f"{food_state.capitalize()} {category.lower()} ({source})"

def parse_curated_ts():
    with open(CURATED_TS_PATH, "r", encoding="utf-8") as f:
        text = f.read()
    # Extract array slice between RAW_INDIAN_FOODS and VERIFIED_INDIAN_FOODS_DATA
    m = re.search(r"const RAW_INDIAN_FOODS:\s*FoodSeedTuple\[\]\s*=\s*\[(.*?)\];\s*\n\s*export const VERIFIED_INDIAN_FOODS_DATA", text, re.S)
    if not m:
        raise RuntimeError("Could not locate RAW_INDIAN_FOODS in indianFoods.ts")
    block = m.group(1)
    # Match each single-line tuple ['id', ...]
    rows = []
    for line in block.splitlines():
        line_s = line.strip()
        if not line_s.startswith("["):
            continue
        js_tuple = line_s.rstrip(",")
        json_like = re.sub(r"([{,]\s*)(label|grams)\s*:", r'\1"\2":', js_tuple)
        def sq_to_dq(match):
            inner = match.group(1).replace('"', '\\"')
            return f'"{inner}"'
        json_like = re.sub(r"'([^']*)'", sq_to_dq, json_like)
        try:
            arr = json.loads(json_like)
            rows.append(arr)
        except Exception as e:
            raise RuntimeError(f"Failed parsing tuple line: {line_s}\nError: {e}")
    return rows

def extract_micros_from_fct(row):
    def g(key):
        return parse_num(row.get(key), allow_trace=True)
    micros = {}
    mapping = [
        ("calcium_mg", "calciumMg", 1.0),
        ("iron_mg", "ironMg", 1.0),
        ("zinc_mg", "zincMg", 1.0),
        ("sodium_mg", "sodiumMg", 1.0),
        ("potassium_mg", "potassiumMg", 1.0),
        ("magnesium_mg", "magnesiumMg", 1.0),
        ("vita_ug", "vitaminAUg", 1.0),
        ("vitc_mg", "vitaminCMg", 1.0),
        ("folate_ug", "folateUg", 1.0),
        ("freesugar_g", "freeSugarG", 1.0),
        ("sfa_mg", "saturatedFatG", 0.001),
        ("cholesterol_mg", "cholesterolMg", 1.0),
    ]
    for src_k, dst_k, mult in mapping:
        val = g(src_k)
        if val is not None and val > 0:
            micros[dst_k] = round(val * mult, 1 if mult == 1.0 else 2)
    vd2 = g("vitd2_ug") or 0.0
    vd3 = g("vitd3_ug") or 0.0
    if (vd2 + vd3) > 0:
        micros["vitaminDUg"] = round(vd2 + vd3, 2)
    return micros

def main():
    stats = {
        "sources": {},
        "totals": {
            "raw_imported": 0,
            "verified": 0,
            "pending_validation": 0,
            "needs_review": 0,
            "rejected": 0,
            "deduplicated": 0,
            "final_canonical_count": 0,
            "total_aliases": 0,
        },
    }

    candidates = []

    def init_source_stat(src):
        if src not in stats["sources"]:
            stats["sources"][src] = {
                "imported": 0,
                "verified": 0,
                "pending_validation": 0,
                "needs_review": 0,
                "rejected": 0,
                "deduplicated": 0,
                "kept": 0,
            }

    # 1. IFCT 2017 (priority 1)
    init_source_stat("IFCT 2017")
    with open(IFCT_PATH, "r", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            stats["sources"]["IFCT 2017"]["imported"] += 1
            stats["totals"]["raw_imported"] += 1
            kcal = parse_num(row.get("energy_kcal_derived"))
            p = parse_num(row.get("protein_g"))
            c = parse_num(row.get("carbohydrate_g"))
            fat = parse_num(row.get("fat_g"))
            fib = parse_num(row.get("total_dietary_fibre_g"))
            water = parse_num(row.get("water_g"))
            ash = parse_num(row.get("ash_g"))
            status, reason = validate_record(kcal, p, c, fat, fib, water, ash, "IFCT 2017")
            stats["sources"]["IFCT 2017"][status] += 1
            stats["totals"][status] += 1
            if status == "rejected":
                continue
            cname, sci, aliases = split_canonical_and_aliases(row.get("food_name"), "IFCT 2017")
            if not cname:
                continue
            cat = map_category(row.get("food_group"), cname, "IFCT 2017")
            fstate = infer_food_state(cname, row.get("food_state"))
            measures = build_default_measures("100 g", 100, cat, fstate)
            candidates.append({
                "priority": 1,
                "id": f"ifct-{row.get('food_code','').strip().lower()}",
                "sourceCode": row.get("food_code", "").strip(),
                "source": "IFCT 2017",
                "name": cname,
                "scientificName": sci,
                "description": build_description(cname, cat, "ICMR-NIN IFCT 2017", fstate),
                "category": cat,
                "foodState": fstate,
                "qualityStatus": status,
                "validationNote": reason,
                "servingLabel": measures[0]["label"],
                "servingGrams": measures[0]["grams"],
                "kcal100": round(kcal),
                "p100": round(p, 1),
                "c100": round(c, 1),
                "f100": round(fat, 1),
                "fib100": round(fib, 1) if fib is not None else 0.0,
                "micros": {},
                "measures": measures,
                "aliases": aliases,
                "barcode": None,
                "brand": "IFCT 2017",
            })

    # 2. INDB (priority 2)
    init_source_stat("INDB")
    for row in load_xlsx_rows(INDB_PATH):
        stats["sources"]["INDB"]["imported"] += 1
        stats["totals"]["raw_imported"] += 1
        kcal = parse_num(row.get("energy_kcal"))
        p = parse_num(row.get("protein_g"))
        c = parse_num(row.get("carb_g"))
        fat = parse_num(row.get("fat_g"))
        fib = parse_num(row.get("fibre_g"))
        status, reason = validate_record(kcal, p, c, fat, fib, None, None, "INDB")
        stats["sources"]["INDB"][status] += 1
        stats["totals"][status] += 1
        if status == "rejected":
            continue
        cname, sci, aliases = split_canonical_and_aliases(row.get("food_name"), "INDB")
        if not cname:
            continue
        cat = map_category("", cname, "INDB")
        fstate = infer_food_state(cname)
        derived = derive_indb_measures(row, kcal, cat)
        primary_lbl = derived[0]["label"] if derived else ("1 bowl (180 g)" if cat in ("Dal & Legumes", "Grains & Rice", "Vegetables & Sabzis") else "100 g")
        primary_g = derived[0]["grams"] if derived else (180 if cat in ("Dal & Legumes", "Grains & Rice", "Vegetables & Sabzis") else 100)
        measures = build_default_measures(primary_lbl, primary_g, cat, fstate, derived)
        code = str(row.get("food_code") or "").strip()
        candidates.append({
            "priority": 2,
            "id": f"indb-{code.lower()}",
            "sourceCode": code,
            "source": "INDB",
            "name": cname,
            "scientificName": sci,
            "description": build_description(cname, cat, "Indian Nutrient Databank", fstate),
            "category": cat,
            "foodState": fstate,
            "qualityStatus": status,
            "validationNote": reason,
            "servingLabel": measures[0]["label"],
            "servingGrams": measures[0]["grams"],
            "kcal100": round(kcal),
            "p100": round(p, 1),
            "c100": round(c, 1),
            "f100": round(fat, 1),
            "fib100": round(fib, 1) if fib is not None else 0.0,
            "micros": extract_micros_from_fct(row),
            "measures": measures,
            "aliases": aliases,
            "barcode": None,
            "brand": "INDB",
        })

    # 3. Calothrix Curated Indian Foods (priority 2.5 - keeps preserved sys-* IDs!)
    init_source_stat("Calothrix Curated")
    for arr in parse_curated_ts():
        stats["sources"]["Calothrix Curated"]["imported"] += 1
        stats["totals"]["raw_imported"] += 1
        fid, raw_name, brand, cat, s_lbl, s_g, kcal100, p100, c100, f100 = arr[:10]
        extra_m = arr[10] if len(arr) > 10 and isinstance(arr[10], list) else None
        barcode = arr[11] if len(arr) > 11 else None
        status, reason = validate_record(float(kcal100), float(p100), float(c100), float(f100), None, None, None, "Calothrix Curated")
        stats["sources"]["Calothrix Curated"][status] += 1
        stats["totals"][status] += 1
        if status == "rejected":
            continue
        if fid in CANONICAL_OVERRIDES:
            ov = CANONICAL_OVERRIDES[fid]
            cname = ov["name"]
            desc = ov["description"]
            cat = ov["category"]
            fstate = ov["foodState"]
            aliases = list(ov["aliases"])
            sci = None
        else:
            cname, sci, aliases = split_canonical_and_aliases(raw_name, "Calothrix Curated")
            fstate = infer_food_state(cname)
            desc = build_description(cname, cat, "Calothrix Curated", fstate)
        measures = build_default_measures(s_lbl, s_g, cat, fstate, extra_m)
        candidates.append({
            "priority": 0 if fid.startswith("sys-") or fid in CANONICAL_OVERRIDES else 2,
            "id": fid,
            "sourceCode": fid,
            "source": "Calothrix Curated",
            "name": cname,
            "scientificName": sci,
            "description": desc,
            "category": cat,
            "foodState": fstate,
            "qualityStatus": status,
            "validationNote": reason,
            "servingLabel": measures[0]["label"],
            "servingGrams": measures[0]["grams"],
            "kcal100": round(kcal100),
            "p100": round(p100, 1),
            "c100": round(c100, 1),
            "f100": round(f100, 1),
            "fib100": None,
            "micros": {},
            "measures": measures,
            "aliases": aliases,
            "barcode": barcode,
            "brand": brand,
        })

    # 4. UK CoFID (priority 3)
    init_source_stat("UK CoFID")
    for row in load_xlsx_rows(UK_PATH):
        stats["sources"]["UK CoFID"]["imported"] += 1
        stats["totals"]["raw_imported"] += 1
        kcal = parse_num(row.get("energy_kcal"))
        p = parse_num(row.get("protein_g"))
        c = parse_num(row.get("carb_g"))
        fat = parse_num(row.get("fat_g"))
        fib = parse_num(row.get("fibre_g"))
        status, reason = validate_record(kcal, p, c, fat, fib, None, None, "UK CoFID")
        stats["sources"]["UK CoFID"][status] += 1
        stats["totals"][status] += 1
        if status == "rejected":
            continue
        cname, sci, aliases = split_canonical_and_aliases(row.get("food_name"), "UK CoFID")
        if not cname:
            continue
        cat = map_category("", cname, "UK CoFID")
        fstate = infer_food_state(cname)
        measures = build_default_measures("100 g", 100, cat, fstate)
        code = str(row.get("food_code_org") or row.get("food_code") or "").strip()
        candidates.append({
            "priority": 3,
            "id": f"uk-{re.sub(r'[^a-z0-9]+', '-', code.lower()).strip('-')}",
            "sourceCode": code,
            "source": "UK CoFID",
            "name": cname,
            "scientificName": sci,
            "description": build_description(cname, cat, "UK CoFID", fstate),
            "category": cat,
            "foodState": fstate,
            "qualityStatus": status,
            "validationNote": reason,
            "servingLabel": measures[0]["label"],
            "servingGrams": measures[0]["grams"],
            "kcal100": round(kcal),
            "p100": round(p, 1),
            "c100": round(c, 1),
            "f100": round(fat, 1),
            "fib100": round(fib, 1) if fib is not None else 0.0,
            "micros": extract_micros_from_fct(row),
            "measures": measures,
            "aliases": aliases,
            "barcode": None,
            "brand": "UK CoFID",
        })

    # 5. USDA FCT (priority 4)
    init_source_stat("USDA")
    for row in load_xlsx_rows(US_PATH):
        stats["sources"]["USDA"]["imported"] += 1
        stats["totals"]["raw_imported"] += 1
        kcal = parse_num(row.get("energy_kcal"))
        p = parse_num(row.get("protein_g"))
        c = parse_num(row.get("carb_g"))
        fat = parse_num(row.get("fat_g"))
        fib = parse_num(row.get("fibre_g"))
        status, reason = validate_record(kcal, p, c, fat, fib, None, None, "USDA")
        stats["sources"]["USDA"][status] += 1
        stats["totals"][status] += 1
        if status == "rejected":
            continue
        cname, sci, aliases = split_canonical_and_aliases(row.get("food_name"), "USDA")
        if not cname:
            continue
        cat = map_category("", cname, "USDA")
        fstate = infer_food_state(cname)
        measures = build_default_measures("100 g", 100, cat, fstate)
        code = str(row.get("food_code_org") or row.get("food_code") or "").strip()
        candidates.append({
            "priority": 4,
            "id": f"us-{re.sub(r'[^a-z0-9]+', '-', code.lower()).strip('-')}",
            "sourceCode": code,
            "source": "USDA",
            "name": cname,
            "scientificName": sci,
            "description": build_description(cname, cat, "USDA FCT", fstate),
            "category": cat,
            "foodState": fstate,
            "qualityStatus": status,
            "validationNote": reason,
            "servingLabel": measures[0]["label"],
            "servingGrams": measures[0]["grams"],
            "kcal100": round(kcal),
            "p100": round(p, 1),
            "c100": round(c, 1),
            "f100": round(fat, 1),
            "fib100": round(fib, 1) if fib is not None else 0.0,
            "micros": extract_micros_from_fct(row),
            "measures": measures,
            "aliases": aliases,
            "barcode": None,
            "brand": "USDA",
        })

    # Deduplicate truly identical items (priority 0 sys-* & IFCT win over duplicates; merge aliases)
    candidates.sort(key=lambda x: (x["priority"], 0 if x["qualityStatus"] == "verified" else 1, x["id"]))
    kept_by_key = {}
    used_ids = set()
    final_foods = []
    alias_records = []

    for item in candidates:
        dkey = slugify_dedup_key(item["name"], item["foodState"], item["category"])
        if dkey in kept_by_key:
            stats["sources"][item["source"]]["deduplicated"] += 1
            stats["totals"]["deduplicated"] += 1
            winner = kept_by_key[dkey]
            # Merge extracted aliases, barcode, and missing micronutrients onto winner
            for a in item["aliases"]:
                if a not in winner["aliases"]:
                    winner["aliases"].append(a)
            if not winner.get("barcode") and item.get("barcode"):
                winner["barcode"] = item["barcode"]
            for mk, mv in item["micros"].items():
                if mk not in winner["micros"]:
                    winner["micros"][mk] = mv
            continue

        # Ensure unique ID
        fid = item["id"]
        if fid in used_ids:
            idx = 2
            while f"{fid}-{idx}" in used_ids:
                idx += 1
            fid = f"{fid}-{idx}"
        item["id"] = fid
        used_ids.add(fid)
        kept_by_key[dkey] = item
        stats["sources"][item["source"]]["kept"] += 1
        final_foods.append(item)

    # Curate final clean JSON structures (STRICTLY English-only canonical foods)
    canonical_output = []
    for f in final_foods:
        sg = max(1, int(round(f["servingGrams"])))
        factor = sg / 100.0
        rec = {
            "id": f["id"],
            "ownerId": "system",
            "name": f["name"],
            "description": f["description"],
            "brand": f["brand"],
            "category": f["category"],
            "source": f["source"],
            "sourceCode": f["sourceCode"],
            "qualityStatus": f["qualityStatus"],
            "verified": f["qualityStatus"] == "verified",
            "preparationState": f["foodState"],
            "defaultUnit": f["servingLabel"],
            "servingLabel": f["servingLabel"],
            "servingGrams": sg,
            "calories": round(f["kcal100"] * factor),
            "protein": round(f["p100"] * factor),
            "carbs": round(f["c100"] * factor),
            "fat": round(f["f100"] * factor),
            "per100g": {
                "calories": f["kcal100"],
                "protein": f["p100"],
                "carbs": f["c100"],
                "fat": f["f100"],
                **({"fiber": f["fib100"]} if f["fib100"] is not None else {}),
            },
            "householdMeasures": f["measures"],
        }
        if f["fib100"] is not None:
            rec["fiber"] = round(f["fib100"] * factor, 1)
        if f["scientificName"]:
            rec["scientificName"] = f["scientificName"]
        if f["micros"]:
            rec["micronutrients"] = f["micros"]
        if f["barcode"]:
            rec["barcode"] = f["barcode"]
        canonical_output.append(rec)

        for al in f["aliases"]:
            alias_records.append({
                "foodId": f["id"],
                "alias": al,
                "source": "dataset_extracted",
            })

    stats["totals"]["final_canonical_count"] = len(canonical_output)
    stats["totals"]["total_aliases"] = len(alias_records)

    with open(OUT_FOODS, "w", encoding="utf-8") as f:
        json.dump(canonical_output, f, ensure_ascii=True, separators=(",", ":"))
    with open(OUT_ALIASES, "w", encoding="utf-8") as f:
        json.dump(alias_records, f, ensure_ascii=False, indent=2)
    with open(OUT_STATS, "w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2)

    os.makedirs(os.path.dirname(OUT_SQL), exist_ok=True)
    with open(OUT_SQL, "w", encoding="utf-8") as f:
        f.write("-- Auto-generated by scripts/build-food-catalog.py\n")
        f.write("-- Standardized English-only canonical foods seed\n\n")
        def sql_str(s):
            if s is None:
                return "NULL"
            return "'" + str(s).replace("'", "''") + "'"
        for rec in canonical_output:
            p100 = json.dumps(rec["per100g"]).replace("'", "''")
            hm = json.dumps(rec["householdMeasures"]).replace("'", "''")
            micros = json.dumps(rec.get("micronutrients", {})).replace("'", "''")
            f.write(
                "INSERT INTO public.foods (id, owner_id, name, description, brand, category, source, source_code, quality_status, verified, preparation_state, default_unit, serving_label, serving_grams, calories, protein, carbs, fat, fiber, per100g, household_measures, barcode, scientific_name, micronutrients) "
                f"VALUES ({sql_str(rec['id'])}, 'system', {sql_str(rec['name'])}, {sql_str(rec['description'])}, {sql_str(rec['brand'])}, {sql_str(rec['category'])}, {sql_str(rec['source'])}, {sql_str(rec['sourceCode'])}, {sql_str(rec['qualityStatus'])}, {'true' if rec['verified'] else 'false'}, {sql_str(rec['preparationState'])}, {sql_str(rec['defaultUnit'])}, {sql_str(rec['servingLabel'])}, {rec['servingGrams']}, {rec['calories']}, {rec['protein']}, {rec['carbs']}, {rec['fat']}, {rec.get('fiber', 'NULL')}, '{p100}'::jsonb, '{hm}'::jsonb, {sql_str(rec.get('barcode'))}, {sql_str(rec.get('scientificName'))}, '{micros}'::jsonb) "
                "ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, category=EXCLUDED.category, source=EXCLUDED.source, quality_status=EXCLUDED.quality_status, verified=EXCLUDED.verified, preparation_state=EXCLUDED.preparation_state, per100g=EXCLUDED.per100g, household_measures=EXCLUDED.household_measures, micronutrients=EXCLUDED.micronutrients;\n"
            )

    print(json.dumps(stats, indent=2))

if __name__ == "__main__":
    main()
