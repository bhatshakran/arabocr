import { apiFetch, aiRequestError, publicServiceMessage } from "./platform.js";
// Isolated, self-contained Quran Space module for Mutalaah
// Uses completely separate storage namespace (mutaala.quran.v1.*) and IndexedDB (MutaalaQuranCache).
// Never modifies MutaalaLibrary or PDF reader state.

const QURAN_API_BASES = [
  "https://api.alquran.cloud/v1",
  "https://alquran.api.islamic.network/v1",
];
const QURAN_COM_API = "https://api.quran.com/api/v4";
const QURAN_CACHE_DB = "MutaalaQuranCache";
const QURAN_CACHE_STORE = "surahs";
const STORAGE_PREFIX = "mutaala.quran.v1.";

const SURAHS_META = [
  [1,"سُورَةُ ٱلْفَاتِحَةِ","Al-Fatihah","The Opener",7,"Meccan"],
  [2,"سُورَةُ البَقَرَةِ","Al-Baqarah","The Cow",286,"Medinan"],
  [3,"سُورَةُ آلِ عِمۡرَانَ","Ali 'Imran","Family of Imran",200,"Medinan"],
  [4,"سُورَةُ النِّسَاءِ","An-Nisa","The Women",176,"Medinan"],
  [5,"سُورَةُ المَائـِدَةِ","Al-Ma'idah","The Table Spread",120,"Medinan"],
  [6,"سُورَةُ الأَنۡعَامِ","Al-An'am","The Cattle",165,"Meccan"],
  [7,"سُورَةُ الأَعۡرَافِ","Al-A'raf","The Heights",206,"Meccan"],
  [8,"سُورَةُ الأَنفَالِ","Al-Anfal","The Spoils of War",75,"Medinan"],
  [9,"سُورَةُ التَّوۡبَةِ","At-Tawbah","The Repentance",129,"Medinan"],
  [10,"سُورَةُ يُونُسَ","Yunus","Jonah",109,"Meccan"],
  [11,"سُورَةُ هُودٍ","Hud","Hud",123,"Meccan"],
  [12,"سُورَةُ يُوسُفَ","Yusuf","Joseph",111,"Meccan"],
  [13,"سُورَةُ الرَّعۡدِ","Ar-Ra'd","The Thunder",43,"Medinan"],
  [14,"سُورَةُ إِبۡرَاهِيمَ","Ibrahim","Abraham",52,"Meccan"],
  [15,"سُورَةُ الحِجۡرِ","Al-Hijr","The Rocky Tract",99,"Meccan"],
  [16,"سُورَةُ النَّحۡلِ","An-Nahl","The Bee",128,"Meccan"],
  [17,"سُورَةُ الإِسۡرَاءِ","Al-Isra","The Night Journey",111,"Meccan"],
  [18,"سُورَةُ الكَهۡفِ","Al-Kahf","The Cave",110,"Meccan"],
  [19,"سُورَةُ مَرۡيَمَ","Maryam","Mary",98,"Meccan"],
  [20,"سُورَةُ طه","Taha","Ta-Ha",135,"Meccan"],
  [21,"سُورَةُ الأَنبِيَاءِ","Al-Anbya","The Prophets",112,"Meccan"],
  [22,"سُورَةُ الحَجِّ","Al-Hajj","The Pilgrimage",78,"Medinan"],
  [23,"سُورَةُ المُؤۡمِنُونَ","Al-Mu'minun","The Believers",118,"Meccan"],
  [24,"سُورَةُ النُّورِ","An-Nur","The Light",64,"Medinan"],
  [25,"سُورَةُ الفُرۡقَانِ","Al-Furqan","The Criterion",77,"Meccan"],
  [26,"سُورَةُ الشُّعَرَاءِ","Ash-Shu'ara","The Poets",227,"Meccan"],
  [27,"سُورَةُ النَّمۡلِ","An-Naml","The Ant",93,"Meccan"],
  [28,"سُورَةُ القَصَصِ","Al-Qasas","The Stories",88,"Meccan"],
  [29,"سُورَةُ العَنكَبُوتِ","Al-'Ankabut","The Spider",69,"Meccan"],
  [30,"سُورَةُ الرُّومِ","Ar-Rum","The Romans",60,"Meccan"],
  [31,"سُورَةُ لُقۡمَانَ","Luqman","Luqman",34,"Meccan"],
  [32,"سُورَةُ السَّجۡدَةِ","As-Sajdah","The Prostration",30,"Meccan"],
  [33,"سُورَةُ الأَحۡزَابِ","Al-Ahzab","The Combined Forces",73,"Medinan"],
  [34,"سُورَةُ سَبَإٍ","Saba","Sheba",54,"Meccan"],
  [35,"سُورَةُ فَاطِرٍ","Fatir","Originator",45,"Meccan"],
  [36,"سُورَةُ يسٓ","Ya-Sin","Ya Sin",83,"Meccan"],
  [37,"سُورَةُ الصَّافَّاتِ","As-Saffat","Those Who Set the Ranks",182,"Meccan"],
  [38,"سُورَةُ صٓ","Sad","The Letter Sad",88,"Meccan"],
  [39,"سُورَةُ الزُّمَرِ","Az-Zumar","The Troops",75,"Meccan"],
  [40,"سُورَةُ غَافِرٍ","Ghafir","The Forgiver",85,"Meccan"],
  [41,"سُورَةُ فُصِّلَتۡ","Fussilat","Explained in Detail",54,"Meccan"],
  [42,"سُورَةُ الشُّورَىٰ","Ash-Shuraa","The Consultation",53,"Meccan"],
  [43,"سُورَةُ الزُّخۡرُفِ","Az-Zukhruf","The Ornaments of Gold",89,"Meccan"],
  [44,"سُورَةُ الدُّخَانِ","Ad-Dukhan","The Smoke",59,"Meccan"],
  [45,"سُورَةُ الجَاثِيَةِ","Al-Jathiyah","The Crouching",37,"Meccan"],
  [46,"سُورَةُ الأَحۡقَافِ","Al-Ahqaf","The Wind-Curved Sandhills",35,"Meccan"],
  [47,"سُورَةُ مُحَمَّدٍ","Muhammad","Muhammad",38,"Medinan"],
  [48,"سُورَةُ الفَتۡحِ","Al-Fath","The Victory",29,"Medinan"],
  [49,"سُورَةُ الحُجُرَاتِ","Al-Hujurat","The Rooms",18,"Medinan"],
  [50,"سُورَةُ قٓ","Qaf","The Letter Qaf",45,"Meccan"],
  [51,"سُورَةُ الذَّارِيَاتِ","Adh-Dhariyat","The Winnowing Winds",60,"Meccan"],
  [52,"سُورَةُ الطُّورِ","At-Tur","The Mount",49,"Meccan"],
  [53,"سُورَةُ النَّجۡمِ","An-Najm","The Star",62,"Meccan"],
  [54,"سُورَةُ القَمَرِ","Al-Qamar","The Moon",55,"Meccan"],
  [55,"سُورَةُ الرَّحۡمَٰن","Ar-Rahman","The Beneficent",78,"Medinan"],
  [56,"سُورَةُ الوَاقِعَةِ","Al-Waqi'ah","The Inevitable",96,"Meccan"],
  [57,"سُورَةُ الحَدِيدِ","Al-Hadid","The Iron",29,"Medinan"],
  [58,"سُورَةُ المُجَادلَةِ","Al-Mujadila","The Pleading Woman",22,"Medinan"],
  [59,"سُورَةُ الحَشۡرِ","Al-Hashr","The Exile",24,"Medinan"],
  [60,"سُورَةُ المُمۡتَحنَةِ","Al-Mumtahanah","She That Is to Be Examined",13,"Medinan"],
  [61,"سُورَةُ الصَّفِّ","As-Saf","The Ranks",14,"Medinan"],
  [62,"سُورَةُ الجُمُعَةِ","Al-Jumu'ah","The Congregation",11,"Medinan"],
  [63,"سُورَةُ المُنَافِقُونَ","Al-Munafiqun","The Hypocrites",11,"Medinan"],
  [64,"سُورَةُ التَّغَابُنِ","At-Taghabun","The Mutual Disillusion",18,"Medinan"],
  [65,"سُورَةُ الطَّلَاقِ","At-Talaq","The Divorce",12,"Medinan"],
  [66,"سُورَةُ التَّحۡرِيمِ","At-Tahrim","The Prohibition",12,"Medinan"],
  [67,"سُورَةُ المُلۡكِ","Al-Mulk","The Sovereignty",30,"Meccan"],
  [68,"سُورَةُ القَلَمِ","Al-Qalam","The Pen",52,"Meccan"],
  [69,"سُورَةُ الحَاقَّةِ","Al-Haqqah","The Reality",52,"Meccan"],
  [70,"سُورَةُ المَعَارِجِ","Al-Ma'arij","The Ascending Stairways",44,"Meccan"],
  [71,"سُورَةُ نُوحٍ","Nuh","Noah",28,"Meccan"],
  [72,"سُورَةُ الجِنِّ","Al-Jinn","The Jinn",28,"Meccan"],
  [73,"سُورَةُ المُزَّمِّلِ","Al-Muzzammil","The Enshrouded One",20,"Meccan"],
  [74,"سُورَةُ المُدَّثِّرِ","Al-Muddaththir","The Cloaked One",56,"Meccan"],
  [75,"سُورَةُ القِيَامَةِ","Al-Qiyamah","The Resurrection",40,"Meccan"],
  [76,"سُورَةُ الإِنسَانِ","Al-Insan","The Man",31,"Medinan"],
  [77,"سُورَةُ المُرۡسَلَاتِ","Al-Mursalat","The Emissaries",50,"Meccan"],
  [78,"سُورَةُ النَّبَإِ","An-Naba","The Tidings",40,"Meccan"],
  [79,"سُورَةُ النَّازِعَاتِ","An-Nazi'at","Those Who Drag Forth",46,"Meccan"],
  [80,"سُورَةُ عَبَسَ","'Abasa","He Frowned",42,"Meccan"],
  [81,"سُورَةُ التَّكۡوِيرِ","At-Takwir","The Overthrowing",29,"Meccan"],
  [82,"سُورَةُ الانفِطَارِ","Al-Infitar","The Cleaving",19,"Meccan"],
  [83,"سُورَةُ المُطَفِّفِينَ","Al-Mutaffifin","The Defrauding",36,"Meccan"],
  [84,"سُورَةُ الانشِقَاقِ","Al-Inshiqaq","The Sundering",25,"Meccan"],
  [85,"سُورَةُ البُرُوجِ","Al-Buruj","The Mansions of the Stars",22,"Meccan"],
  [86,"سُورَةُ الطَّارِقِ","At-Tariq","The Nightcommer",17,"Meccan"],
  [87,"سُورَةُ الأَعۡلَىٰ","Al-A'la","The Most High",19,"Meccan"],
  [88,"سُورَةُ الغَاشِيَةِ","Al-Ghashiyah","The Overwhelming",26,"Meccan"],
  [89,"سُورَةُ الفَجۡرِ","Al-Fajr","The Dawn",30,"Meccan"],
  [90,"سُورَةُ البَلَدِ","Al-Balad","The City",20,"Meccan"],
  [91,"سُورَةُ الشَّمۡسِ","Ash-Shams","The Sun",15,"Meccan"],
  [92,"سُورَةُ اللَّيۡلِ","Al-Layl","The Night",21,"Meccan"],
  [93,"سُورَةُ الضُّحَىٰ","Ad-Duhaa","The Morning Hours",11,"Meccan"],
  [94,"سُورَةُ الشَّرۡحِ","Ash-Sharh","The Relief",8,"Meccan"],
  [95,"سُورَةُ التِّينِ","At-Tin","The Fig",8,"Meccan"],
  [96,"سُورَةُ العَلَقِ","Al-'Alaq","The Clot",19,"Meccan"],
  [97,"سُورَةُ القَدۡرِ","Al-Qadr","The Power",5,"Meccan"],
  [98,"سُورَةُ البَيِّنَةِ","Al-Bayyinah","The Clear Proof",8,"Medinan"],
  [99,"سُورَةُ الزَّلۡزَلَةِ","Az-Zalzalah","The Earthquake",8,"Medinan"],
  [100,"سُورَةُ العَادِيَاتِ","Al-'Adiyat","The Courser",11,"Meccan"],
  [101,"سُورَةُ القَارِعَةِ","Al-Qari'ah","The Calamity",11,"Meccan"],
  [102,"سُورَةُ التَّكَاثُرِ","At-Takathur","The Rivalry in World Increase",8,"Meccan"],
  [103,"سُورَةُ العَصۡرِ","Al-'Asr","The Declining Day",3,"Meccan"],
  [104,"سُورَةُ الهُمَزَةِ","Al-Humazah","The Traducer",9,"Meccan"],
  [105,"سُورَةُ الفِيلِ","Al-Fil","The Elephant",5,"Meccan"],
  [106,"سُورَةُ قُرَيۡشٍ","Quraysh","Quraysh",4,"Meccan"],
  [107,"سُورَةُ المَاعُونِ","Al-Ma'un","The Small Kindnesses",7,"Meccan"],
  [108,"سُورَةُ الكَوۡثَرِ","Al-Kawthar","The Abundance",3,"Meccan"],
  [109,"سُورَةُ الكَافِرُونَ","Al-Kafirun","The Disbelievers",6,"Meccan"],
  [110,"سُورَةُ النَّصۡرِ","An-Nasr","The Divine Support",3,"Medinan"],
  [111,"سُورَةُ المَسَدِ","Al-Masad","The Palm Fiber",5,"Meccan"],
  [112,"سُورَةُ الإِخۡلَاصِ","Al-Ikhlas","The Sincerity",4,"Meccan"],
  [113,"سُورَةُ الفَلَقِ","Al-Falaq","The Daybreak",5,"Meccan"],
  [114,"سُورَةُ النَّاسِ","An-Nas","Mankind",6,"Meccan"],
].map(([number, name, englishName, englishNameTranslation, numberOfAyahs, revelationType]) => ({
  number, name, englishName, englishNameTranslation, numberOfAyahs, revelationType,
}));

const JUZ_STARTS = [
  [1,1,1,"الم"],[2,2,142,"سيقول"],[3,2,253,"تلك الرسل"],[4,3,93,"لن تنالوا"],[5,4,24,"والمحصنات"],
  [6,4,148,"لا يحب الله"],[7,5,82,"وإذا سمعوا"],[8,6,111,"ولو أننا"],[9,7,88,"قال الملأ"],[10,8,41,"واعلموا"],
  [11,9,93,"يعتذرون"],[12,11,6,"وما من دابة"],[13,12,53,"وما أبرئ"],[14,15,1,"ربما"],[15,17,1,"سبحان الذي"],
  [16,18,75,"قال ألم"],[17,21,1,"اقترب للناس"],[18,23,1,"قد أفلح"],[19,25,21,"وقال الذين"],[20,27,56,"أمن خلق"],
  [21,29,46,"اتل ما أوحي"],[22,33,31,"ومن يقنت"],[23,36,28,"وما لي"],[24,39,32,"فمن أظلم"],[25,41,47,"إليه يرد"],
  [26,46,1,"حم"],[27,51,31,"قال فما خطبكم"],[28,58,1,"قد سمع الله"],[29,67,1,"تبارك الذي"],[30,78,1,"عمّ يتساءلون"],
].map(([juz, surah, ayah, label]) => ({ juz, surah, ayah, label }));

const RECITERS = [
  { id: "alafasy", nameAr: "مشاري راشد العفاسي", nameEn: "Mishary Rashid Alafasy", everyAyah: "Alafasy_128kbps", cdnEdition: "ar.alafasy", bitrate: 128 },
  { id: "husary", nameAr: "محمود خليل الحصري (مرتل)", nameEn: "Mahmoud Khalil Al-Husary", everyAyah: "Husary_128kbps", cdnEdition: "ar.husary", bitrate: 128 },
  { id: "husary-muallim", nameAr: "محمود خليل الحصري (معلم)", nameEn: "Al-Husary (Muallim / Teaching)", everyAyah: "Husary_Muallim_128kbps", cdnEdition: "ar.husarymujawwad", bitrate: 128 },
  { id: "minshawi", nameAr: "محمد صديق المنشاوي (مرتل)", nameEn: "Mohamed Siddiq Al-Minshawi", everyAyah: "Minshawy_Murattal_128kbps", cdnEdition: "ar.minshawi", bitrate: 128 },
  { id: "abdulbasit", nameAr: "عبد الباسط عبد الصمد (مرتل)", nameEn: "Abdul Basit (Murattal)", everyAyah: "Abdul_Basit_Murattal_128kbps", cdnEdition: "ar.abdulbasitmurattal", bitrate: 192 },
  { id: "dosari", nameAr: "ياسر الدوسري", nameEn: "Yasser Al-Dosari", everyAyah: "Yasser_Ad-Dussary_128kbps", cdnEdition: "ar.alafasy", bitrate: 128 },
  { id: "hudhaify", nameAr: "علي بن عبد الرحمن الحذيفي", nameEn: "Ali Al-Hudhaify", everyAyah: "Hudhaify_128kbps", cdnEdition: "ar.hudhaify", bitrate: 128 },
  { id: "ghamdi", nameAr: "سعد الغامدي", nameEn: "Saad Al-Ghamdi", everyAyah: "Ghamadi_40kbps", cdnEdition: "ar.alafasy", bitrate: 128 },
  { id: "muaiqly", nameAr: "ماهر المعيقلي", nameEn: "Maher Al-Muaiqly", everyAyah: "MaherAlMuaiqly128kbps", cdnEdition: "ar.mahermuaiqly", bitrate: 128 },
  { id: "sudais", nameAr: "عبد الرحمن السديس", nameEn: "Abdurrahman As-Sudais", everyAyah: "Abdurrahmaan_As-Sudais_192kbps", cdnEdition: "ar.abdurrahmaansudais", bitrate: 192 },
];

const TRANSLATIONS = [
  { id: "none", label: "— None / بدون —", lang: "none" },
  { id: "en.sahih", label: "English · Saheeh International", lang: "en" },
  { id: "en.itani", label: "English · Clear Quran (Talal Itani)", lang: "en" },
  { id: "en.asad", label: "English · Muhammad Asad", lang: "en" },
  { id: "en.yusufali", label: "English · Abdullah Yusuf Ali", lang: "en" },
  { id: "en.pickthall", label: "English · Pickthall", lang: "en" },
  { id: "en.transliteration", label: "Transliteration · Pronunciation", lang: "en" },
  { id: "ur.jalandhry", label: "اردو · فتح محمد جالندھری", lang: "ur" },
  { id: "ur.junagarhi", label: "اردو · محمد جوناگڑھی", lang: "ur" },
  { id: "ur.maududi", label: "اردو · تفہیم القرآن (مودودی)", lang: "ur" },
  { id: "ur.kanzuliman", label: "اردو · کنز الایمان (احمد رضا)", lang: "ur" },
  { id: "ur.ahmedali", label: "اردو · احمد علی", lang: "ur" },
];

const TAFSIRS = [
  { id: "ar.muyassar", label: "التفسير الميسر (العربية)", lang: "ar" },
  { id: "ar.jalalayn", label: "تفسير الجلالين (العربية)", lang: "ar" },
];

const SCRIPTS = [
  { id: "quran-uthmani", labelAr: "الرسم العثماني (Uthmani)", labelEn: "Uthmani Mushaf" },
  { id: "quran-simple", labelAr: "إملائي مشكول (Simple)", labelEn: "Simple Vocalized" },
  { id: "quran-simple-clean", labelAr: "بلا تشكيل (Clean)", labelEn: "Clean Unvowelled" },
];

const ARABIC_DIACRITICS_STRIP_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/gu;
const BASMALAH_UTHMANI = "بِسۡمِ ٱللَّهِ ٱلرَّحۡمَـٰنِ ٱلرَّحِیمِ";
const BASMALAH_REGEX = /^بِسْ?مِ\s+[ٱا]للَّ?هِ\s+[ٱا]لرَّحْ?مَ[ـٰ]?نِ\s+[ٱا]لرَّحِی?ي?مِ\s*/u;

const Q_STRINGS = {
  ar: {
    spaceTitle: "القرآن الكريم",
    spaceSub: "تلاوة وترجمة وتفسير وتدبر",
    backHome: "المكتبة",
    tabSurahs: "السور",
    tabJuz: "الأجزاء",
    tabBookmarks: "العلامات",
    tabNotes: "التدبرات",
    searchSurahPh: "ابحث عن سورة بالاسم أو الرقم…",
    continueReading: "متابعة القراءة",
    modeStudy: "الآيات",
    modeMushaf: "المصحف",
    wbwToggle: "كلمة بكلمة",
    lookupToggle: "معجم الكلمات",
    lookupToastOn: "وضع المعجم مفعّل: اضغط على أي كلمة للبحث وحفظها في معجمك",
    lookupToastOff: "تم إيقاف وضع المعجم",
    lookupWordTitle: "بحث في المعجم وحفظ الكلمة",
    searchQuran: "بحث في القرآن",
    settingsTitle: "إعدادات المصحف",
    reciter: "القارئ",
    primaryTrans: "الترجمة الأولى",
    secondaryTrans: "الترجمة الثانية (مزدوج)",
    tafsirEdition: "التفسير",
    scriptStyle: "رسم المصحف",
    fontFamily: "خط القرآن",
    fontSize: "حجم خط القرآن",
    autoScroll: "تمرير تلقائي مع التلاوة",
    autoNextSurah: "الانتقال التلقائي للسورة التالية",
    hifzTitle: "الحفظ والتكرار",
    repeatAyah: "تكرار الآية",
    rangeFrom: "من آية",
    rangeTo: "إلى آية",
    applyRange: "تفعيل التكرار",
    clearRange: "إلغاء",
    playSurah: "تلاوة السورة",
    prevSurah: "السورة السابقة",
    nextSurah: "السورة التالية",
    tafsirBtn: "التفسير",
    aiBtn: "إعراب وتدبر AI",
    noteBtn: "تدبر",
    copyBtn: "نسخ",
    copyCleanBtn: "نسخ بلا تشكيل",
    bookmarkBtn: "حفظ",
    meccan: "مكية",
    medinan: "مدنية",
    versesUnit: "آية",
    juzPrefix: "الجزء",
    noBookmarks: "لا توجد علامات محفوظة بعد. اضغط على أيقونة الحفظ بجانب أي آية.",
    noNotes: "لا توجد تدبرات محفوظة بعد. دوّن تأملاتك حول أي آية.",
    exportNotesMd: "تصدير التدبرات (.md)",
    searchModalTitle: "البحث في القرآن الكريم",
    searchInputPh: "اكتب كلمة أو عبارة للبحث…",
    searchScopeAll: "القرآن كاملاً",
    searchScopeCurrent: "السورة الحالية فقط",
    searchBtn: "بحث",
    loadingSurah: "جارٍ تحميل السورة…",
    loadingWbw: "جارٍ تحميل معاني الكلمات…",
    copiedToast: "تم نسخ الآية",
    copiedCleanToast: "تم نسخ الآية بلا تشكيل",
    noteModalTitle: "تدبر وملاحظة على الآية",
    notePlaceholder: "اكتب تأملك أو فائدتك حول هذه الآية…",
    saveNote: "حفظ التدبر",
    deleteNote: "حذف",
    aiModalTitle: "التحليل اللغوي والتدبر (Mutalaah AI)",
    aiLoading: "جارٍ تحليل الآية لغوياً وتفسيرياً…",
    saveAiToNote: "حفظ في التدبرات",
  },
  en: {
    spaceTitle: "Al-Quran",
    spaceSub: "Recitation, Translation, Tafsir & Tadabbur",
    backHome: "Library",
    tabSurahs: "Surahs",
    tabJuz: "Juz",
    tabBookmarks: "Bookmarks",
    tabNotes: "Notes",
    searchSurahPh: "Filter surah by name or #…",
    continueReading: "Continue Reading",
    modeStudy: "Ayah View",
    modeMushaf: "Mushaf",
    wbwToggle: "Word-by-Word",
    lookupToggle: "Word Lookup",
    lookupToastOn: "Word Lookup on: tap any Quranic word to inspect & save to My Dictionary",
    lookupToastOff: "Word Lookup off",
    lookupWordTitle: "Look up & save to Dictionary",
    searchQuran: "Search Quran",
    settingsTitle: "Quran Settings",
    reciter: "Reciter",
    primaryTrans: "Primary Translation",
    secondaryTrans: "Secondary Translation (Dual)",
    tafsirEdition: "Tafsir",
    scriptStyle: "Arabic Script",
    fontFamily: "Arabic Font",
    fontSize: "Arabic Font Size",
    autoScroll: "Auto-scroll during recitation",
    autoNextSurah: "Auto-advance to next Surah",
    hifzTitle: "Hifz & Memorization Loop",
    repeatAyah: "Repeat each Ayah",
    rangeFrom: "From Ayah",
    rangeTo: "To Ayah",
    applyRange: "Loop Range",
    clearRange: "Clear",
    playSurah: "Play Surah",
    prevSurah: "Prev Surah",
    nextSurah: "Next Surah",
    tafsirBtn: "Tafsir",
    aiBtn: "AI I'rab & Study",
    noteBtn: "Note",
    copyBtn: "Copy",
    copyCleanBtn: "Copy plain",
    bookmarkBtn: "Bookmark",
    meccan: "Meccan",
    medinan: "Medinan",
    versesUnit: "verses",
    juzPrefix: "Juz",
    noBookmarks: "No bookmarked verses yet. Tap the bookmark icon on any Ayah.",
    noNotes: "No reflections yet. Save your personal notes on any Ayah.",
    exportNotesMd: "Export Reflections (.md)",
    searchModalTitle: "Search the Holy Quran",
    searchInputPh: "Search Arabic, English, or Urdu keyword…",
    searchScopeAll: "Entire Quran",
    searchScopeCurrent: "Current Surah",
    searchBtn: "Search",
    loadingSurah: "Loading Surah…",
    loadingWbw: "Loading word-by-word meanings…",
    copiedToast: "Copied Ayah",
    copiedCleanToast: "Copied plain unvowelled Ayah",
    noteModalTitle: "Ayah Reflection / Note",
    notePlaceholder: "Write your reflection, linguistic note, or takeaway…",
    saveNote: "Save Reflection",
    deleteNote: "Delete",
    aiModalTitle: "Linguistic I'rab & Reflection (Mutalaah AI)",
    aiLoading: "Analyzing Ayah morphology, I'rab & meaning…",
    saveAiToNote: "Save to Reflections",
  },
  ur: {
    spaceTitle: "قرآن مجید",
    spaceSub: "تلاوت، ترجمہ، تفسیر اور تدبر",
    backHome: "کتب خانہ",
    tabSurahs: "سورتیں",
    tabJuz: "پارے",
    tabBookmarks: "نشانیاں",
    tabNotes: "نوٹس",
    searchSurahPh: "سورت کا نام یا نمبر تلاش کریں…",
    continueReading: "مطالعہ جاری رکھیں",
    modeStudy: "آیات و ترجمہ",
    modeMushaf: "مصحف",
    wbwToggle: "لفظ بہ لفظ",
    lookupToggle: "لغت کی تلاش",
    lookupToastOn: "لغت موڈ آن ہے: کسی بھی قرآنی لفظ پر کلک کریں اور اپنی لغت میں محفوظ کریں",
    lookupToastOff: "لغت موڈ بند ہو گیا",
    lookupWordTitle: "لغت میں تلاش اور محفوظ کریں",
    searchQuran: "تلاشِ قرآن",
    settingsTitle: "قرآن کی ترتیبات",
    reciter: "قاری",
    primaryTrans: "پہلا ترجمہ",
    secondaryTrans: "دوسرا ترجمہ (دوہرا)",
    tafsirEdition: "تفسیر",
    scriptStyle: "رسم الخط",
    fontFamily: "قرآنی فونٹ",
    fontSize: "قرآنی خط کا سائز",
    autoScroll: "تلاوت کے ساتھ خودکار اسکرول",
    autoNextSurah: "اگلی سورت خودکار شروع کریں",
    hifzTitle: "حفظ اور تکرار",
    repeatAyah: "آیت کی تکرار",
    rangeFrom: "آیت سے",
    rangeTo: "آیت تک",
    applyRange: "لوپ لگائیں",
    clearRange: "ختم کریں",
    playSurah: "تلاوت شروع کریں",
    prevSurah: "پچھلی سورت",
    nextSurah: "اگلی سورت",
    tafsirBtn: "تفسیر",
    aiBtn: "اعراب و تدبر AI",
    noteBtn: "نوٹ",
    copyBtn: "کاپی",
    copyCleanBtn: "بغیر اعراب کاپی",
    bookmarkBtn: "محفوظ",
    meccan: "مکی",
    medinan: "مدنی",
    versesUnit: "آیات",
    juzPrefix: "پارہ",
    noBookmarks: "ابھی کوئی آیت محفوظ نہیں۔ کسی بھی آیت پر بک مارک دبائیں۔",
    noNotes: "ابھی کوئی تدبر محفوظ نہیں۔ کسی بھی آیت پر اپنا نوٹ لکھیں۔",
    exportNotesMd: "نوٹس ایکسپورٹ کریں (.md)",
    searchModalTitle: "قرآن مجید میں تلاش",
    searchInputPh: "عربی، اردو یا انگریزی لفظ لکھیں…",
    searchScopeAll: "مکمل قرآن",
    searchScopeCurrent: "صرف موجودہ سورت",
    searchBtn: "تلاش",
    loadingSurah: "سورت لوڈ ہو رہی ہے…",
    loadingWbw: "لفظ بہ لفظ معانی لوڈ ہو رہے ہیں…",
    copiedToast: "آیت کاپی ہو گئی",
    copiedCleanToast: "آیت بغیر اعراب کاپی ہو گئی",
    noteModalTitle: "آیت پر ذاتی نوٹ / تدبر",
    notePlaceholder: "اس آیت کے بارے میں اپنا نوٹ یا فائدہ لکھیں…",
    saveNote: "محفوظ کریں",
    deleteNote: "حذف کریں",
    aiModalTitle: "لغوی اعراب اور تدبر (Mutalaah AI)",
    aiLoading: "آیت کا لغوی اور تفسیری تجزیہ جاری ہے…",
    saveAiToNote: "نوٹس میں محفوظ کریں",
  },
};

function qGet(key, fallback) {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    return raw !== null ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function qSet(key, val) {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(val));
  } catch {
    // ignore storage quota errors
  }
}

function getLang() {
  const l = window.__mutalaahBridge?.getUiLang?.() || document.documentElement.lang || "ar";
  return Q_STRINGS[l] ? l : "ar";
}

function qDict() {
  return Q_STRINGS[getLang()] || Q_STRINGS.ar;
}

function qToast(msg, kind = "info") {
  if (window.__mutalaahBridge?.showToast) {
    window.__mutalaahBridge.showToast(msg, { kind, duration: 2400 });
  }
}

function toArabicDigits(num) {
  const digits = "٠١٢٣٤٥٦٧٨٩";
  return String(num).replace(/\d/g, (d) => digits[Number(d)]);
}

function pad3(n) {
  return String(n).padStart(3, "0");
}

function stripDiacritics(str) {
  return String(str || "")
    .replace(ARABIC_DIACRITICS_STRIP_RE, "")
    .replace(/ٱ/g, "ا")
    .replace(/ـ/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Separate IndexedDB cache purely for Quran API responses
function openQuranCacheDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(QURAN_CACHE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(QURAN_CACHE_STORE)) {
        db.createObjectStore(QURAN_CACHE_STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readQuranCache(key) {
  try {
    const db = await openQuranCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(QURAN_CACHE_STORE, "readonly");
      const req = tx.objectStore(QURAN_CACHE_STORE).get(key);
      req.onsuccess = () => resolve(req.result?.data || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeQuranCache(key, data) {
  try {
    const db = await openQuranCacheDb();
    await new Promise((resolve) => {
      const tx = db.transaction(QURAN_CACHE_STORE, "readwrite");
      tx.objectStore(QURAN_CACHE_STORE).put({ key, data, savedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore cache failure
  }
}

async function fetchAlQuranJson(path, signal) {
  let lastErr = null;
  for (const base of QURAN_API_BASES) {
    try {
      const res = await apiFetch(`${base}${path}`, { signal, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (payload?.code === 200 && payload?.data) return payload.data;
      throw new Error(payload?.status || "Unexpected API response");
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
    }
  }
  throw lastErr || new Error("Could not reach Quran API.");
}

const ARABIC_LETTER_RE = /[\u0621-\u064A\u066E-\u0671\u0670]/u;

function normalizeWbwAudioUrl(rawUrl, base = "https://audio.qurancdn.com") {
  const clean = String(rawUrl || "").trim();
  if (!clean) return "";
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith("//")) return `https:${clean}`;
  return `${base}/${clean.replace(/^\/+/, "")}`;
}

async function fetchSurahWordByWord(surahNumber, langCode = "en", signal) {
  const lang = langCode === "ur" ? "ur" : "en";
  const cacheKey = `wbw:v3:${surahNumber}:${lang}`;
  const cached = await readQuranCache(cacheKey);
  if (cached) return cached;

  const versesByNum = {};
  let page = 1;
  let totalPages = 1;
  while (page <= totalPages && page <= 12) {
    const url = `${QURAN_COM_API}/verses/by_chapter/${surahNumber}?language=${lang}&words=true&word_fields=text_uthmani,text_imlaei,audio_url,location,position&fields=verse_key,verse_number&per_page=50&page=${page}`;
    const res = await apiFetch(url, { signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`Word-by-word API error (${res.status})`);
    const json = await res.json();
    totalPages = Number(json?.pagination?.total_pages || 1);
    for (const v of json?.verses || []) {
      const keyParts = String(v.verse_key || "").split(":");
      const verseSurah = Number(keyParts[0]) || surahNumber;
      const verseAyah = Number(keyParts[1]) || Number(v.verse_number) || 0;
      if (!verseAyah) continue;

      const sortedRaw = [...(v.words || [])]
        .filter((w) => w && w.char_type_name === "word")
        .sort((a, b) => Number(a.position || 0) - Number(b.position || 0));

      const words = [];
      let spokenIndex = 0;
      for (const w of sortedRaw) {
        const arText = String(w.text_uthmani || w.text || "").trim();
        // Skip standalone ornamental/waqf symbols (e.g. Rub el Hizb ۞ or pause signs) that have no Arabic letters
        if (!arText || !ARABIC_LETTER_RE.test(arText)) continue;
        spokenIndex += 1;

        const canonicalRel = `wbw/${pad3(verseSurah)}_${pad3(verseAyah)}_${pad3(spokenIndex)}.mp3`;
        const canonicalPrimary = `https://audio.qurancdn.com/${canonicalRel}`;
        const canonicalMirror = `https://verses.quran.com/${canonicalRel}`;
        const apiUrl = normalizeWbwAudioUrl(w.audio_url);

        // Build strictly aligned audio fallback list: canonical spoken-word index first so off-by-one API shifts never play the wrong word
        const audioCandidates = [canonicalPrimary, canonicalMirror];
        if (apiUrl && !audioCandidates.includes(apiUrl)) {
          audioCandidates.push(apiUrl);
        }

        words.push({
          pos: spokenIndex,
          ar: arText,
          imlaei: String(w.text_imlaei || "").trim(),
          tr: w.translation?.text || "",
          tl: w.transliteration?.text || "",
          audio: canonicalPrimary,
          audioFallbacks: audioCandidates,
        });
      }
      versesByNum[verseAyah] = words;
    }
    page += 1;
  }
  await writeQuranCache(cacheKey, versesByNum);
  return versesByNum;
}

const qState = {
  initialized: false,
  surahNumber: qGet("lastSurah", 1),
  lastAyah: qGet("lastAyah", 1),
  sidebarTab: "surahs",
  viewMode: qGet("viewMode", "study"), // "study" | "mushaf"
  wbwEnabled: qGet("wbwEnabled", false),
  lookupMode: qGet("lookupMode", false),
  reciterId: qGet("reciterId", "alafasy"),
  primaryTrans: qGet("primaryTrans", "en.sahih"),
  secondaryTrans: qGet("secondaryTrans", "ur.jalandhry"),
  tafsirId: qGet("tafsirId", "ar.muyassar"),
  scriptId: qGet("scriptId", "quran-uthmani"),
  fontFamily: qGet("fontFamily", "Amiri"),
  fontSize: qGet("fontSize", 32),
  playbackSpeed: qGet("playbackSpeed", 1),
  autoScroll: qGet("autoScroll", true),
  autoNextSurah: qGet("autoNextSurah", true),
  repeatPerAyah: qGet("repeatPerAyah", 1), // 1,2,3,5,10,0(infinite)
  loopFrom: null,
  loopTo: null,
  bookmarks: qGet("bookmarks", []), // [{ key: "2:255", surah: 2, ayah: 255, snippet: "", savedAt }]
  notes: qGet("notes", {}), // { "2:255": { text, updatedAt, snippet, surah, ayah } }
  currentSurahData: null, // { meta, ayahs: [...] }
  currentWbw: null,
  playingAyah: null,
  isPlaying: false,
  repeatCounter: 0,
  expandedTafsir: new Set(),
  selectedMushafAyah: null,
  loadAbort: null,
  memCache: new Map(),
  preloadAudio: null,
  wordAudio: null,
  wordAudioSeq: 0,
  activeWordTile: null,
  editingNoteKey: null,
  currentAiAyah: null,
  currentAiMarkdown: "",
};

const qEls = {};

function queryQuranEls() {
  const ids = [
    "quranScreen", "quranBackBtn", "quranSidebarToggleBtn", "quranSidebar", "quranSidebarOverlay",
    "quranSurahSearch", "quranSidebarList", "quranContinueCard", "quranHeaderTitle", "quranHeaderMeta",
    "quranViewStudyBtn", "quranViewMushafBtn", "quranWbwBtn", "quranLookupModeBtn", "quranDictBtn", "quranDictCountBadge", "quranSearchOpenBtn", "quranSettingsBtn",
    "quranThemeBtn", "quranContentScroll", "quranVersesHost", "quranStatusBox",
    "quranSettingsDrawer", "quranCloseSettingsBtn", "quranReciterSelect", "quranPrimaryTransSelect",
    "quranSecondaryTransSelect", "quranTafsirSelect", "quranScriptSelect", "quranFontSelect",
    "quranFontSizeRange", "quranFontSizeOut", "quranAutoScrollToggle", "quranAutoNextToggle",
    "quranRepeatSelect", "quranLoopFromInput", "quranLoopToInput", "quranApplyLoopBtn", "quranClearLoopBtn",
    "quranLoopBadge", "quranAudioEl", "quranPlayPauseBtn", "quranPlayIcon", "quranPauseIcon",
    "quranPrevAyahBtn", "quranNextAyahBtn", "quranPlayerTitle", "quranPlayerSub", "quranSpeedSelect",
    "quranSeekBar", "quranCurrTime", "quranDurTime", "quranQuickReciterSelect", "quranHifzToggleBtn",
    "quranSearchBackdrop", "quranSearchModal", "quranCloseSearchBtn", "quranSearchForm",
    "quranSearchInput", "quranSearchLangSelect", "quranSearchScopeSelect", "quranSearchResults",
    "quranNoteBackdrop", "quranNoteModal", "quranCloseNoteBtn", "quranNoteVersePreview",
    "quranNoteTextarea", "quranSaveNoteBtn", "quranDeleteNoteBtn",
    "quranAiBackdrop", "quranAiModal", "quranCloseAiBtn", "quranAiLoading", "quranAiError",
    "quranAiContent", "quranAiSaveNoteBtn",
    "quranExportNotesBtn", "quranMushafQuickBar", "quranMushafQuickInfo", "quranMushafQuickTrans",
    "quranMushafQuickPlay", "quranMushafQuickTafsir", "quranMushafQuickBookmark", "quranMushafQuickClose",
  ];
  for (const id of ids) qEls[id] = document.querySelector(`#${id}`);
}

function getReciter(id = qState.reciterId) {
  return RECITERS.find((r) => r.id === id) || RECITERS[0];
}

function getAyahAudioUrls(surahNum, ayahNum, globalNum) {
  const rec = getReciter();
  const primary = `https://everyayah.com/data/${rec.everyAyah}/${pad3(surahNum)}${pad3(ayahNum)}.mp3`;
  const fallback = globalNum
    ? `https://cdn.islamic.network/quran/audio/${rec.bitrate}/${rec.cdnEdition}/${globalNum}.mp3`
    : primary;
  return { primary, fallback };
}

function applyQuranLabels() {
  const d = qDict();
  document.querySelectorAll("[data-qi18n]").forEach((el) => {
    const k = el.getAttribute("data-qi18n");
    if (k && d[k]) el.textContent = d[k];
  });
  document.querySelectorAll("[data-qi18n-ph]").forEach((el) => {
    const k = el.getAttribute("data-qi18n-ph");
    if (k && d[k]) el.setAttribute("placeholder", d[k]);
  });
  populateQuranSelects();
  renderSidebarList();
  renderContinueBanner();
  if (qState.currentSurahData) renderCurrentSurah();
}

function populateQuranSelects() {
  const isAr = getLang() === "ar" || getLang() === "ur";
  const fill = (selectEl, items, selectedVal, labelFn) => {
    if (!selectEl) return;
    selectEl.replaceChildren();
    for (const item of items) {
      const opt = document.createElement("option");
      opt.value = item.id;
      opt.textContent = labelFn(item);
      if (item.id === selectedVal) opt.selected = true;
      selectEl.appendChild(opt);
    }
  };
  fill(qEls.quranReciterSelect, RECITERS, qState.reciterId, (r) => (isAr ? r.nameAr : r.nameEn));
  fill(qEls.quranQuickReciterSelect, RECITERS, qState.reciterId, (r) => (isAr ? r.nameAr : r.nameEn));
  fill(qEls.quranPrimaryTransSelect, TRANSLATIONS, qState.primaryTrans, (t) => t.label);
  fill(qEls.quranSecondaryTransSelect, TRANSLATIONS, qState.secondaryTrans, (t) => t.label);
  fill(qEls.quranTafsirSelect, TAFSIRS, qState.tafsirId, (t) => t.label);
  fill(qEls.quranScriptSelect, SCRIPTS, qState.scriptId, (s) => (isAr ? s.labelAr : s.labelEn));

  if (qEls.quranFontSelect) qEls.quranFontSelect.value = qState.fontFamily;
  if (qEls.quranFontSizeRange) qEls.quranFontSizeRange.value = String(qState.fontSize);
  if (qEls.quranFontSizeOut) qEls.quranFontSizeOut.textContent = `${qState.fontSize}px`;
  if (qEls.quranAutoScrollToggle) qEls.quranAutoScrollToggle.checked = qState.autoScroll;
  if (qEls.quranAutoNextToggle) qEls.quranAutoNextToggle.checked = qState.autoNextSurah;
  if (qEls.quranRepeatSelect) qEls.quranRepeatSelect.value = String(qState.repeatPerAyah);
  if (qEls.quranSpeedSelect) qEls.quranSpeedSelect.value = String(qState.playbackSpeed);
}

function applyQuranTypographyVars() {
  if (!qEls.quranScreen) return;
  qEls.quranScreen.style.setProperty("--quran-font-size", `${qState.fontSize}px`);
  qEls.quranScreen.style.setProperty(
    "--quran-font-family",
    `"${qState.fontFamily}", "Scheherazade New", "Amiri", "Noto Naskh Arabic", serif`,
  );
}

function renderContinueBanner() {
  if (!qEls.quranContinueCard) return;
  const meta = SURAHS_META[qState.surahNumber - 1] || SURAHS_META[0];
  const d = qDict();
  const isAr = getLang() === "ar" || getLang() === "ur";
  qEls.quranContinueCard.innerHTML = `
    <div class="quran-continue-meta">
      <small>${d.continueReading}</small>
      <strong>${isAr ? meta.name : `${meta.number}. ${meta.englishName}`} · ${isAr ? `آية ${toArabicDigits(qState.lastAyah)}` : `Ayah ${qState.lastAyah}`}</strong>
    </div>
    <span class="quran-continue-go">→</span>
  `;
}

function renderSidebarList() {
  if (!qEls.quranSidebarList) return;
  const d = qDict();
  const isAr = getLang() === "ar" || getLang() === "ur";
  const query = (qEls.quranSurahSearch?.value || "").trim().toLowerCase();
  const list = qEls.quranSidebarList;
  list.replaceChildren();

  document.querySelectorAll(".quran-sidebar-tab").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.qtab === qState.sidebarTab);
  });
  qEls.quranSurahSearch?.parentElement?.classList.toggle("is-hidden", qState.sidebarTab !== "surahs");
  qEls.quranExportNotesBtn?.classList.toggle("is-hidden", qState.sidebarTab !== "notes");

  if (qState.sidebarTab === "surahs") {
    const filtered = SURAHS_META.filter((s) => {
      if (!query) return true;
      return String(s.number) === query
        || s.englishName.toLowerCase().includes(query)
        || s.englishNameTranslation.toLowerCase().includes(query)
        || stripDiacritics(s.name).includes(stripDiacritics(query));
    });
    for (const s of filtered) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quran-surah-item" + (s.number === qState.surahNumber ? " is-active" : "");
      const revLabel = s.revelationType === "Meccan" ? d.meccan : d.medinan;
      btn.innerHTML = `
        <span class="quran-surah-num">${isAr ? toArabicDigits(s.number) : s.number}</span>
        <span class="quran-surah-info">
          <strong class="quran-surah-ar" dir="rtl" lang="ar">${s.name}</strong>
          <small>${s.englishName} · ${s.numberOfAyahs} ${d.versesUnit} · ${revLabel}</small>
        </span>
      `;
      btn.addEventListener("click", () => {
        closeMobileSidebar();
        void loadSurah(s.number, 1);
      });
      list.appendChild(btn);
    }
    return;
  }

  if (qState.sidebarTab === "juz") {
    for (const j of JUZ_STARTS) {
      const s = SURAHS_META[j.surah - 1];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quran-surah-item";
      btn.innerHTML = `
        <span class="quran-surah-num">${isAr ? toArabicDigits(j.juz) : j.juz}</span>
        <span class="quran-surah-info">
          <strong class="quran-surah-ar" dir="rtl" lang="ar">${d.juzPrefix} ${isAr ? toArabicDigits(j.juz) : j.juz} — ${j.label}</strong>
          <small>${s.englishName} (${j.surah}:${j.ayah})</small>
        </span>
      `;
      btn.addEventListener("click", () => {
        closeMobileSidebar();
        void loadSurah(j.surah, j.ayah);
      });
      list.appendChild(btn);
    }
    return;
  }

  if (qState.sidebarTab === "bookmarks") {
    if (!qState.bookmarks.length) {
      const empty = document.createElement("div");
      empty.className = "quran-sidebar-empty";
      empty.textContent = d.noBookmarks;
      list.appendChild(empty);
      return;
    }
    for (const bm of qState.bookmarks) {
      const s = SURAHS_META[bm.surah - 1] || SURAHS_META[0];
      const item = document.createElement("div");
      item.className = "quran-saved-item";
      item.innerHTML = `
        <div class="quran-saved-head">
          <strong>${s.name} (${bm.surah}:${bm.ayah})</strong>
          <button type="button" class="quran-mini-del" aria-label="Delete">×</button>
        </div>
        <p dir="rtl" lang="ar">${bm.snippet || ""}</p>
      `;
      item.addEventListener("click", (e) => {
        if (e.target.closest(".quran-mini-del")) return;
        closeMobileSidebar();
        void loadSurah(bm.surah, bm.ayah);
      });
      item.querySelector(".quran-mini-del")?.addEventListener("click", () => {
        toggleBookmark(bm.surah, bm.ayah, bm.snippet);
      });
      list.appendChild(item);
    }
    return;
  }

  if (qState.sidebarTab === "notes") {
    const entries = Object.entries(qState.notes || {});
    if (!entries.length) {
      const empty = document.createElement("div");
      empty.className = "quran-sidebar-empty";
      empty.textContent = d.noNotes;
      list.appendChild(empty);
      return;
    }
    entries.sort((a, b) => String(b[1].updatedAt || "").localeCompare(String(a[1].updatedAt || "")));
    for (const [key, note] of entries) {
      const s = SURAHS_META[(note.surah || 1) - 1] || SURAHS_META[0];
      const item = document.createElement("div");
      item.className = "quran-saved-item";
      item.innerHTML = `
        <div class="quran-saved-head">
          <strong>${s.name} (${key})</strong>
          <button type="button" class="quran-mini-del" aria-label="Delete">×</button>
        </div>
        <p>${escapeHtml(note.text || "")}</p>
      `;
      item.addEventListener("click", (e) => {
        if (e.target.closest(".quran-mini-del")) return;
        closeMobileSidebar();
        void loadSurah(note.surah, note.ayah);
      });
      item.querySelector(".quran-mini-del")?.addEventListener("click", () => {
        delete qState.notes[key];
        qSet("notes", qState.notes);
        renderSidebarList();
        if (qState.currentSurahData) renderCurrentSurah();
      });
      list.appendChild(item);
    }
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function closeMobileSidebar() {
  qEls.quranSidebar?.classList.remove("is-open");
  qEls.quranSidebarOverlay?.classList.add("is-hidden");
}

function isBookmarked(surah, ayah) {
  return qState.bookmarks.some((b) => b.key === `${surah}:${ayah}`);
}

function toggleBookmark(surah, ayah, snippet = "") {
  const key = `${surah}:${ayah}`;
  const idx = qState.bookmarks.findIndex((b) => b.key === key);
  if (idx >= 0) {
    qState.bookmarks.splice(idx, 1);
  } else {
    qState.bookmarks.unshift({
      key,
      surah,
      ayah,
      snippet: String(snippet || "").slice(0, 90),
      savedAt: new Date().toISOString(),
    });
  }
  qSet("bookmarks", qState.bookmarks);
  renderSidebarList();
  // Update button state in DOM without full re-render
  const card = qEls.quranVersesHost?.querySelector(`[data-ayah="${ayah}"] .quran-bm-btn`);
  if (card) card.classList.toggle("is-active", isBookmarked(surah, ayah));
}

async function loadSurah(surahNumber, targetAyah = 1, { autoplay = false } = {}) {
  const num = Math.max(1, Math.min(114, Number(surahNumber) || 1));
  qState.surahNumber = num;
  qState.lastAyah = Math.max(1, Number(targetAyah) || 1);
  qState.expandedTafsir.clear();
  qState.selectedMushafAyah = null;
  qState.loopFrom = null;
  qState.loopTo = null;
  syncLoopUi();
  hideMushafQuickBar();
  qSet("lastSurah", num);
  qSet("lastAyah", qState.lastAyah);
  renderContinueBanner();
  renderSidebarList();

  const meta = SURAHS_META[num - 1];
  const d = qDict();
  if (qEls.quranHeaderTitle) qEls.quranHeaderTitle.textContent = meta.name;
  if (qEls.quranHeaderMeta) {
    const rev = meta.revelationType === "Meccan" ? d.meccan : d.medinan;
    qEls.quranHeaderMeta.textContent = `${meta.number}. ${meta.englishName} (${meta.englishNameTranslation}) · ${meta.numberOfAyahs} ${d.versesUnit} · ${rev}`;
  }

  qState.loadAbort?.abort();
  const controller = new AbortController();
  qState.loadAbort = controller;

  const editions = [qState.scriptId];
  if (qState.primaryTrans && qState.primaryTrans !== "none") editions.push(qState.primaryTrans);
  if (qState.secondaryTrans && qState.secondaryTrans !== "none" && qState.secondaryTrans !== qState.primaryTrans) {
    editions.push(qState.secondaryTrans);
  }
  if (qState.tafsirId) editions.push(qState.tafsirId);

  const cacheKey = `surah:${num}:${editions.join(",")}`;
  let merged = qState.memCache.get(cacheKey) || await readQuranCache(cacheKey);

  if (!merged) {
    if (qEls.quranStatusBox) {
      qEls.quranStatusBox.classList.remove("is-hidden");
      qEls.quranStatusBox.innerHTML = `<span class="spinner dark-spinner"></span> <span>${d.loadingSurah}</span>`;
    }
    if (qEls.quranVersesHost) qEls.quranVersesHost.replaceChildren();
    try {
      const data = await fetchAlQuranJson(`/surah/${num}/editions/${editions.join(",")}`, controller.signal);
      const list = Array.isArray(data) ? data : [data];
      const byEd = new Map(list.map((ed) => [ed.edition?.identifier, ed]));
      const arEd = byEd.get(qState.scriptId) || list[0];
      const t1Ed = qState.primaryTrans !== "none" ? byEd.get(qState.primaryTrans) : null;
      const t2Ed = qState.secondaryTrans !== "none" ? byEd.get(qState.secondaryTrans) : null;
      const tafEd = byEd.get(qState.tafsirId) || null;

      const ayahs = (arEd?.ayahs || []).map((a, idx) => {
        let arText = String(a.text || "").trim();
        // Strip leading Basmalah from Ayah 1 of surahs other than Al-Fatihah (1) and At-Tawbah (9)
        if (num !== 1 && num !== 9 && a.numberInSurah === 1) {
          arText = arText.replace(BASMALAH_REGEX, "").trim() || arText;
        }
        return {
          numberInSurah: a.numberInSurah,
          globalNumber: a.number,
          juz: a.juz,
          page: a.page,
          sajda: Boolean(a.sajda),
          arabic: arText,
          trans1: t1Ed?.ayahs?.[idx]?.text || "",
          trans1Lang: qState.primaryTrans.split(".")[0],
          trans1Name: t1Ed?.edition?.englishName || "",
          trans2: t2Ed?.ayahs?.[idx]?.text || "",
          trans2Lang: qState.secondaryTrans.split(".")[0],
          trans2Name: t2Ed?.edition?.englishName || "",
          tafsir: tafEd?.ayahs?.[idx]?.text || "",
          tafsirName: tafEd?.edition?.name || "",
        };
      });
      merged = { meta, ayahs };
      qState.memCache.set(cacheKey, merged);
      void writeQuranCache(cacheKey, merged);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (qEls.quranStatusBox) {
        qEls.quranStatusBox.classList.remove("is-hidden");
        qEls.quranStatusBox.innerHTML = `<div class="quran-error-box"><strong>Could not load Surah ${num}</strong><p>${escapeHtml(err?.message || "Check internet connection.")}</p><button type="button" class="mini-button" id="quranRetrySurahBtn">Retry</button></div>`;
        qEls.quranStatusBox.querySelector("#quranRetrySurahBtn")?.addEventListener("click", () => void loadSurah(num, targetAyah));
      }
      return;
    }
  }

  if (controller.signal.aborted) return;
  qState.currentSurahData = merged;
  qState.currentWbw = null;
  qEls.quranStatusBox?.classList.add("is-hidden");

  if (qEls.quranLoopFromInput) {
    qEls.quranLoopFromInput.max = String(meta.numberOfAyahs);
    qEls.quranLoopFromInput.value = "1";
  }
  if (qEls.quranLoopToInput) {
    qEls.quranLoopToInput.max = String(meta.numberOfAyahs);
    qEls.quranLoopToInput.value = String(Math.min(meta.numberOfAyahs, 7));
  }

  renderCurrentSurah();

  if (qState.wbwEnabled) {
    void loadWbwForCurrentSurah(controller.signal);
  }

  if (targetAyah > 1) {
    requestAnimationFrame(() => scrollToAyah(targetAyah, "auto"));
  } else if (qEls.quranContentScroll) {
    qEls.quranContentScroll.scrollTop = 0;
  }

  if (autoplay) {
    void playAyah(targetAyah || 1);
  } else if (!qState.isPlaying) {
    updatePlayerHeader(num, targetAyah || 1);
  }
}

async function loadWbwForCurrentSurah(signal) {
  if (!qState.currentSurahData) return;
  const num = qState.currentSurahData.meta.number;
  const wbwLang = qState.secondaryTrans.startsWith("ur.") || getLang() === "ur" ? "ur" : "en";
  try {
    const map = await fetchSurahWordByWord(num, wbwLang, signal);
    if (signal?.aborted || qState.surahNumber !== num) return;
    qState.currentWbw = map;
    if (qState.viewMode === "study") renderCurrentSurah();
  } catch (err) {
    if (!signal?.aborted) {
      qToast("Word-by-word service unavailable; showing standard script.", "warning");
    }
  }
}

function stopWordAudio() {
  qState.wordAudioSeq += 1;
  if (qState.wordAudio) {
    try {
      qState.wordAudio.onended = null;
      qState.wordAudio.onerror = null;
      qState.wordAudio.pause();
      qState.wordAudio.removeAttribute("src");
      qState.wordAudio.load();
    } catch {
      // ignore
    }
    qState.wordAudio = null;
  }
  if (qState.activeWordTile) {
    qState.activeWordTile.classList.remove("is-speaking");
    qState.activeWordTile = null;
  }
}

function playWordAudio(urlsOrSingle, tileEl = null) {
  const candidates = (Array.isArray(urlsOrSingle) ? urlsOrSingle : [urlsOrSingle]).filter(Boolean);
  if (!candidates.length) return;

  // Pause full-ayah recitation so individual word audio never overlaps it
  if (qState.isPlaying) pauseQuranAudio();
  stopWordAudio();

  const seq = qState.wordAudioSeq;
  if (tileEl) {
    tileEl.classList.add("is-speaking");
    qState.activeWordTile = tileEl;
  }

  const tryIndex = (idx) => {
    if (seq !== qState.wordAudioSeq) return;
    if (idx >= candidates.length) {
      if (qState.activeWordTile === tileEl && tileEl) {
        tileEl.classList.remove("is-speaking");
        qState.activeWordTile = null;
      }
      return;
    }
    try {
      const audio = new Audio();
      audio.preload = "auto";
      audio.src = candidates[idx];
      qState.wordAudio = audio;
      audio.onended = () => {
        if (seq !== qState.wordAudioSeq) return;
        if (qState.activeWordTile === tileEl && tileEl) {
          tileEl.classList.remove("is-speaking");
          qState.activeWordTile = null;
        }
      };
      audio.onerror = () => {
        if (seq !== qState.wordAudioSeq) return;
        tryIndex(idx + 1);
      };
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          if (seq !== qState.wordAudioSeq) return;
          tryIndex(idx + 1);
        });
      }
    } catch {
      tryIndex(idx + 1);
    }
  };

  tryIndex(0);
}

function openQuranWordLookup(wordText, meta, ayah) {
  const clean = String(wordText || "").trim();
  if (!clean) return;
  if (qState.isPlaying) pauseQuranAudio();
  stopWordAudio();
  window.__mutalaahBridge?.lookupWord?.({
    word: clean,
    context: ayah?.arabic || "",
    surahMeta: meta || null,
    ayahNumber: ayah?.numberInSurah || null,
  });
}

function isQuranWordSaved(wordText) {
  try {
    return Boolean(window.__mutalaahBridge?.isWordSaved?.(wordText));
  } catch {
    return false;
  }
}

function appendInteractiveArabicWords(container, arabicText, meta, ayah, { isMushaf = false } = {}) {
  const tokens = String(arabicText || "").split(/(\s+)/u);
  for (const tok of tokens) {
    if (!tok) continue;
    if (/^\s+$/u.test(tok) || !ARABIC_LETTER_RE.test(tok)) {
      container.appendChild(document.createTextNode(tok));
      continue;
    }
    const span = document.createElement("span");
    span.className = "quran-word-token" + (isQuranWordSaved(tok) ? " is-saved-word" : "");
    span.textContent = tok;
    span.dataset.word = tok;
    span.addEventListener("click", (ev) => {
      if (qState.lookupMode || ev.altKey) {
        ev.preventDefault();
        ev.stopPropagation();
        openQuranWordLookup(tok, meta, ayah);
      }
    });
    span.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openQuranWordLookup(tok, meta, ayah);
    });
    container.appendChild(span);
  }
}

function syncQuranLookupUi() {
  qEls.quranLookupModeBtn?.classList.toggle("is-active", qState.lookupMode);
  qEls.quranLookupModeBtn?.setAttribute("aria-pressed", String(qState.lookupMode));
  qEls.quranScreen?.classList.toggle("quran-lookup-active", qState.lookupMode);
}

function refreshQuranSavedWordMarks() {
  if (!qEls.quranVersesHost) return;
  qEls.quranVersesHost.querySelectorAll(".quran-word-token[data-word], .quran-wbw-word[data-word]").forEach((el) => {
    const w = el.dataset.word || "";
    el.classList.toggle("is-saved-word", isQuranWordSaved(w));
  });
}

function renderCurrentSurah() {
  const host = qEls.quranVersesHost;
  if (!host || !qState.currentSurahData) return;
  const { meta, ayahs } = qState.currentSurahData;
  const d = qDict();
  const isArUi = getLang() === "ar" || getLang() === "ur";

  qEls.quranViewStudyBtn?.classList.toggle("is-active", qState.viewMode === "study");
  qEls.quranViewMushafBtn?.classList.toggle("is-active", qState.viewMode === "mushaf");
  qEls.quranWbwBtn?.classList.toggle("is-active", qState.wbwEnabled);
  syncQuranLookupUi();

  host.replaceChildren();

  // Ornate Surah Header Banner
  const banner = document.createElement("div");
  banner.className = "quran-surah-banner";
  const revLabel = meta.revelationType === "Meccan" ? d.meccan : d.medinan;
  banner.innerHTML = `
    <div class="quran-banner-ornament">۞</div>
    <h2 class="quran-banner-ar" dir="rtl" lang="ar">${meta.name}</h2>
    <p class="quran-banner-en">${meta.englishName} — ${meta.englishNameTranslation}</p>
    <div class="quran-banner-pills">
      <span>${revLabel}</span>
      <span>${isArUi ? toArabicDigits(meta.numberOfAyahs) : meta.numberOfAyahs} ${d.versesUnit}</span>
      <button type="button" class="quran-banner-play-btn" id="quranBannerPlayBtn">▶ ${d.playSurah}</button>
    </div>
  `;
  banner.querySelector("#quranBannerPlayBtn")?.addEventListener("click", () => void playAyah(1));
  host.appendChild(banner);

  // Basmalah header (except Surah 1 where it is Ayah 1, and Surah 9 At-Tawbah)
  if (meta.number !== 1 && meta.number !== 9) {
    const bas = document.createElement("div");
    bas.className = "quran-basmalah";
    bas.dir = "rtl";
    bas.lang = "ar";
    bas.textContent = BASMALAH_UTHMANI;
    host.appendChild(bas);
  }

  if (qState.viewMode === "mushaf") {
    renderMushafMode(host, meta, ayahs);
  } else {
    renderStudyMode(host, meta, ayahs, d);
  }

  // Bottom Prev / Next Surah Navigation
  const nav = document.createElement("div");
  nav.className = "quran-bottom-nav";
  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "secondary-button";
  prevBtn.disabled = meta.number <= 1;
  prevBtn.textContent = meta.number > 1 ? `← ${SURAHS_META[meta.number - 2].name}` : d.prevSurah;
  prevBtn.addEventListener("click", () => {
    if (meta.number > 1) void loadSurah(meta.number - 1, 1);
  });

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "secondary-button";
  nextBtn.disabled = meta.number >= 114;
  nextBtn.textContent = meta.number < 114 ? `${SURAHS_META[meta.number].name} →` : d.nextSurah;
  nextBtn.addEventListener("click", () => {
    if (meta.number < 114) void loadSurah(meta.number + 1, 1);
  });

  nav.append(prevBtn, nextBtn);
  host.appendChild(nav);
}

function renderMushafMode(host, meta, ayahs) {
  const page = document.createElement("article");
  page.className = "quran-mushaf-sheet";
  page.dir = "rtl";
  page.lang = "ar";

  const frag = document.createDocumentFragment();
  for (const ayah of ayahs) {
    const span = document.createElement("span");
    span.className = "quran-mushaf-ayah"
      + (qState.playingAyah === ayah.numberInSurah ? " is-playing" : "")
      + (qState.selectedMushafAyah === ayah.numberInSurah ? " is-selected" : "");
    span.dataset.ayah = String(ayah.numberInSurah);

    appendInteractiveArabicWords(span, ayah.arabic, meta, ayah, { isMushaf: true });
    span.appendChild(document.createTextNode(" "));
    const endMark = document.createElement("span");
    endMark.className = "quran-ayah-endmark";
    endMark.textContent = `﴿${toArabicDigits(ayah.numberInSurah)}﴾`;

    span.append(endMark, document.createTextNode(" "));
    span.addEventListener("click", () => {
      qState.selectedMushafAyah = ayah.numberInSurah;
      qState.lastAyah = ayah.numberInSurah;
      qSet("lastAyah", ayah.numberInSurah);
      renderContinueBanner();
      host.querySelectorAll(".quran-mushaf-ayah.is-selected").forEach((el) => el.classList.remove("is-selected"));
      span.classList.add("is-selected");
      showMushafQuickBar(meta, ayah);
    });
    frag.appendChild(span);
  }
  page.appendChild(frag);
  host.appendChild(page);
}

function showMushafQuickBar(meta, ayah) {
  if (!qEls.quranMushafQuickBar) return;
  qEls.quranMushafQuickBar.classList.remove("is-hidden");
  if (qEls.quranMushafQuickInfo) {
    qEls.quranMushafQuickInfo.textContent = `${meta.name} · ${meta.number}:${ayah.numberInSurah}`;
  }
  if (qEls.quranMushafQuickTrans) {
    const txt = ayah.trans1 || ayah.trans2 || ayah.tafsir || "";
    qEls.quranMushafQuickTrans.textContent = txt;
    qEls.quranMushafQuickTrans.dir = (ayah.trans1Lang === "ur" || (!ayah.trans1 && ayah.trans2Lang === "ur") || (!ayah.trans1 && !ayah.trans2)) ? "rtl" : "ltr";
  }
  if (qEls.quranMushafQuickBookmark) {
    qEls.quranMushafQuickBookmark.classList.toggle("is-active", isBookmarked(meta.number, ayah.numberInSurah));
  }
  qEls.quranMushafQuickBar.dataset.ayah = String(ayah.numberInSurah);
}

function hideMushafQuickBar() {
  qEls.quranMushafQuickBar?.classList.add("is-hidden");
}

function renderStudyMode(host, meta, ayahs, d) {
  const frag = document.createDocumentFragment();
  for (const ayah of ayahs) {
    const key = `${meta.number}:${ayah.numberInSurah}`;
    const hasNote = Boolean(qState.notes?.[key]?.text);
    const bookmarked = isBookmarked(meta.number, ayah.numberInSurah);
    const isPlayingThis = qState.playingAyah === ayah.numberInSurah;

    const card = document.createElement("article");
    card.className = "quran-ayah-card" + (isPlayingThis ? " is-playing" : "");
    card.dataset.ayah = String(ayah.numberInSurah);

    // Top action bar
    const top = document.createElement("div");
    top.className = "quran-ayah-top";

    const badge = document.createElement("span");
    badge.className = "quran-ayah-badge";
    badge.textContent = `${meta.number}:${ayah.numberInSurah}`;

    const metaChips = document.createElement("span");
    metaChips.className = "quran-ayah-submeta";
    metaChips.textContent = `${d.juzPrefix} ${ayah.juz} · p.${ayah.page}${ayah.sajda ? " · ۩" : ""}`;

    const actions = document.createElement("div");
    actions.className = "quran-ayah-actions";

    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "quran-act-btn" + (isPlayingThis && qState.isPlaying ? " is-active" : "");
    playBtn.title = "Play Ayah";
    playBtn.innerHTML = isPlayingThis && qState.isPlaying ? "⏸" : "▶";
    playBtn.addEventListener("click", () => {
      if (qState.playingAyah === ayah.numberInSurah && qState.isPlaying) {
        pauseQuranAudio();
      } else {
        void playAyah(ayah.numberInSurah);
      }
    });

    const tafsirBtn = document.createElement("button");
    tafsirBtn.type = "button";
    tafsirBtn.className = "quran-act-btn" + (qState.expandedTafsir.has(ayah.numberInSurah) ? " is-active" : "");
    tafsirBtn.textContent = d.tafsirBtn;
    tafsirBtn.addEventListener("click", () => {
      const box = card.querySelector(".quran-tafsir-box");
      const open = !qState.expandedTafsir.has(ayah.numberInSurah);
      if (open) qState.expandedTafsir.add(ayah.numberInSurah);
      else qState.expandedTafsir.delete(ayah.numberInSurah);
      tafsirBtn.classList.toggle("is-active", open);
      box?.classList.toggle("is-hidden", !open);
    });

    const aiBtn = document.createElement("button");
    aiBtn.type = "button";
    aiBtn.className = "quran-act-btn quran-act-ai";
    aiBtn.textContent = d.aiBtn;
    aiBtn.addEventListener("click", () => void openAiAyahStudy(meta, ayah));

    const noteBtn = document.createElement("button");
    noteBtn.type = "button";
    noteBtn.className = "quran-act-btn" + (hasNote ? " is-active" : "");
    noteBtn.textContent = hasNote ? `✎ ${d.noteBtn}` : d.noteBtn;
    noteBtn.addEventListener("click", () => openNoteModal(meta, ayah));

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "quran-act-btn";
    copyBtn.title = `${d.copyBtn} (Shift+Click: ${d.copyCleanBtn})`;
    copyBtn.textContent = d.copyBtn;
    copyBtn.addEventListener("click", (ev) => {
      const clean = ev.shiftKey;
      const textToCopy = clean ? stripDiacritics(ayah.arabic) : `${ayah.arabic} ﴿${ayah.numberInSurah}﴾`;
      void navigator.clipboard?.writeText(textToCopy).then(() => {
        qToast(clean ? d.copiedCleanToast : d.copiedToast, "success");
      });
    });

    const copyPlainBtn = document.createElement("button");
    copyPlainBtn.type = "button";
    copyPlainBtn.className = "quran-act-btn";
    copyPlainBtn.title = d.copyCleanBtn;
    copyPlainBtn.textContent = "ع";
    copyPlainBtn.addEventListener("click", () => {
      void navigator.clipboard?.writeText(stripDiacritics(ayah.arabic)).then(() => {
        qToast(d.copiedCleanToast, "success");
      });
    });

    const bmBtn = document.createElement("button");
    bmBtn.type = "button";
    bmBtn.className = "quran-act-btn quran-bm-btn" + (bookmarked ? " is-active" : "");
    bmBtn.title = d.bookmarkBtn;
    bmBtn.innerHTML = "★";
    bmBtn.addEventListener("click", () => toggleBookmark(meta.number, ayah.numberInSurah, ayah.arabic));

    actions.append(playBtn, tafsirBtn, aiBtn, noteBtn, copyBtn, copyPlainBtn, bmBtn);
    const leftMeta = document.createElement("div");
    leftMeta.className = "quran-ayah-leftmeta";
    leftMeta.append(badge, metaChips);
    top.append(leftMeta, actions);
    card.appendChild(top);

    // Arabic verse (or Word-by-Word interlinear tiles)
    const wbwWords = qState.wbwEnabled ? qState.currentWbw?.[ayah.numberInSurah] : null;
    if (wbwWords && wbwWords.length) {
      const wbwGrid = document.createElement("div");
      wbwGrid.className = "quran-wbw-grid";
      wbwGrid.dir = "rtl";
      for (const w of wbwWords) {
        const lookupWordStr = w.imlaei || w.ar;
        const tile = document.createElement("div");
        tile.className = "quran-wbw-word" + (isQuranWordSaved(lookupWordStr) || isQuranWordSaved(w.ar) ? " is-saved-word" : "");
        tile.dataset.word = lookupWordStr;
        tile.setAttribute("role", "button");
        tile.tabIndex = 0;
        tile.title = qState.lookupMode ? d.lookupWordTitle : (w.audio ? "اضغط للاستماع · Click to recite" : w.tl);

        const arSpan = document.createElement("span");
        arSpan.className = "quran-wbw-ar";
        arSpan.lang = "ar";
        arSpan.textContent = w.ar;

        const trSpan = document.createElement("span");
        trSpan.className = "quran-wbw-tr";
        trSpan.dir = "auto";
        trSpan.textContent = w.tr;

        const lookupBtn = document.createElement("button");
        lookupBtn.type = "button";
        lookupBtn.className = "quran-wbw-lookup-btn";
        lookupBtn.title = d.lookupWordTitle || "Look up & save to Dictionary";
        lookupBtn.setAttribute("aria-label", `${d.lookupWordTitle || "Look up"} ${w.ar}`);
        lookupBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 5.5A3.5 3.5 0 0 1 7.5 2H11v17H7.5A3.5 3.5 0 0 0 4 22z"/><path d="M20 5.5A3.5 3.5 0 0 0 16.5 2H13v17h3.5A3.5 3.5 0 0 1 20 22z"/></svg>';
        lookupBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          openQuranWordLookup(lookupWordStr, meta, ayah);
        });

        const triggerTile = (ev) => {
          if (qState.lookupMode || ev?.altKey) {
            openQuranWordLookup(lookupWordStr, meta, ayah);
          } else {
            const urls = Array.isArray(w.audioFallbacks) && w.audioFallbacks.length ? w.audioFallbacks : [w.audio];
            playWordAudio(urls, tile);
          }
        };

        tile.addEventListener("click", triggerTile);
        tile.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            triggerTile(ev);
          }
        });

        tile.append(lookupBtn, arSpan, trSpan);
        wbwGrid.appendChild(tile);
      }
      card.appendChild(wbwGrid);
    } else {
      const arEl = document.createElement("div");
      arEl.className = "quran-ayah-arabic";
      arEl.dir = "rtl";
      arEl.lang = "ar";
      appendInteractiveArabicWords(arEl, ayah.arabic, meta, ayah);
      arEl.appendChild(document.createTextNode(" "));
      const endMark = document.createElement("span");
      endMark.className = "quran-ayah-endmark";
      endMark.textContent = `﴿${toArabicDigits(ayah.numberInSurah)}﴾`;
      arEl.appendChild(endMark);
      arEl.addEventListener("click", () => {
        qState.lastAyah = ayah.numberInSurah;
        qSet("lastAyah", ayah.numberInSurah);
        renderContinueBanner();
      });
      card.appendChild(arEl);
    }

    // Translations (Primary & Optional Secondary Dual Translation)
    if (ayah.trans1) {
      const t1 = document.createElement("div");
      t1.className = "quran-ayah-trans";
      t1.dir = ayah.trans1Lang === "ur" || ayah.trans1Lang === "ar" ? "rtl" : "ltr";
      t1.lang = ayah.trans1Lang;
      t1.innerHTML = `<p>${escapeHtml(ayah.trans1)}</p><small>${escapeHtml(ayah.trans1Name)}</small>`;
      card.appendChild(t1);
    }

    if (ayah.trans2 && qState.secondaryTrans !== qState.primaryTrans) {
      const t2 = document.createElement("div");
      t2.className = "quran-ayah-trans quran-ayah-trans-secondary";
      t2.dir = ayah.trans2Lang === "ur" || ayah.trans2Lang === "ar" ? "rtl" : "ltr";
      t2.lang = ayah.trans2Lang;
      t2.innerHTML = `<p>${escapeHtml(ayah.trans2)}</p><small>${escapeHtml(ayah.trans2Name)}</small>`;
      card.appendChild(t2);
    }

    // Inline Tafsir Drawer (expandable)
    if (ayah.tafsir) {
      const tafBox = document.createElement("div");
      tafBox.className = "quran-tafsir-box" + (qState.expandedTafsir.has(ayah.numberInSurah) ? "" : " is-hidden");
      tafBox.dir = "rtl";
      tafBox.lang = "ar";
      tafBox.innerHTML = `<strong>${escapeHtml(ayah.tafsirName || d.tafsirBtn)}</strong><p>${escapeHtml(ayah.tafsir)}</p>`;
      card.appendChild(tafBox);
    }

    // Saved Personal Reflection preview
    if (hasNote) {
      const noteEl = document.createElement("div");
      noteEl.className = "quran-inline-note";
      noteEl.dir = "auto";
      noteEl.textContent = qState.notes[key].text;
      noteEl.addEventListener("click", () => openNoteModal(meta, ayah));
      card.appendChild(noteEl);
    }

    frag.appendChild(card);
  }
  host.appendChild(frag);
}

// --- Audio Recitation Engine with Preload, Fallback CDN, Repeat & Range Loop ---
function updatePlayerHeader(surahNum, ayahNum) {
  const meta = SURAHS_META[surahNum - 1] || SURAHS_META[0];
  const rec = getReciter();
  const isAr = getLang() === "ar" || getLang() === "ur";
  if (qEls.quranPlayerTitle) {
    qEls.quranPlayerTitle.textContent = `${meta.name} · ${surahNum}:${ayahNum}`;
  }
  if (qEls.quranPlayerSub) {
    const rep = qState.repeatPerAyah === 0 ? "∞" : (qState.repeatPerAyah > 1 ? `${qState.repeatCounter + 1}/${qState.repeatPerAyah}×` : "");
    const range = qState.loopFrom && qState.loopTo ? ` · [${qState.loopFrom}–${qState.loopTo}]` : "";
    qEls.quranPlayerSub.textContent = `${isAr ? rec.nameAr : rec.nameEn}${rep ? ` · ${rep}` : ""}${range}`;
  }
}

function syncPlayPauseUi() {
  qEls.quranPlayIcon?.classList.toggle("is-hidden", qState.isPlaying);
  qEls.quranPauseIcon?.classList.toggle("is-hidden", !qState.isPlaying);
  qEls.quranVersesHost?.querySelectorAll(".quran-ayah-card, .quran-mushaf-ayah").forEach((el) => {
    const isCurrent = Number(el.dataset.ayah) === qState.playingAyah;
    el.classList.toggle("is-playing", isCurrent);
    const btn = el.querySelector(".quran-ayah-actions .quran-act-btn");
    if (btn) {
      btn.classList.toggle("is-active", isCurrent && qState.isPlaying);
      btn.innerHTML = isCurrent && qState.isPlaying ? "⏸" : "▶";
    }
  });
}

function scrollToAyah(ayahNum, behavior = "smooth") {
  const el = qEls.quranVersesHost?.querySelector(`[data-ayah="${ayahNum}"]`);
  if (el) el.scrollIntoView({ behavior, block: "center" });
}

function preloadNextAyah(ayahNum) {
  if (!qState.currentSurahData) return;
  const next = qState.currentSurahData.ayahs.find((a) => a.numberInSurah === ayahNum + 1);
  if (!next) return;
  const { primary } = getAyahAudioUrls(qState.surahNumber, next.numberInSurah, next.globalNumber);
  try {
    qState.preloadAudio = new Audio();
    qState.preloadAudio.preload = "auto";
    qState.preloadAudio.src = primary;
  } catch {
    // ignore
  }
}

async function playAyah(ayahNum, { resetRepeat = true } = {}) {
  if (!qState.currentSurahData || !qEls.quranAudioEl) return;
  const ayah = qState.currentSurahData.ayahs.find((a) => a.numberInSurah === ayahNum);
  if (!ayah) return;

  if (resetRepeat) qState.repeatCounter = 0;
  qState.playingAyah = ayah.numberInSurah;
  qState.lastAyah = ayah.numberInSurah;
  qSet("lastAyah", ayah.numberInSurah);
  renderContinueBanner();

  const { primary, fallback } = getAyahAudioUrls(qState.surahNumber, ayah.numberInSurah, ayah.globalNumber);
  const audio = qEls.quranAudioEl;
  audio.dataset.fallbackUrl = fallback;
  audio.dataset.triedFallback = "false";
  audio.src = primary;
  audio.playbackRate = Number(qState.playbackSpeed || 1);

  updatePlayerHeader(qState.surahNumber, ayah.numberInSurah);
  if (qState.autoScroll) scrollToAyah(ayah.numberInSurah, "smooth");
  preloadNextAyah(ayah.numberInSurah);

  try {
    await audio.play();
    qState.isPlaying = true;
    syncPlayPauseUi();
  } catch {
    qState.isPlaying = false;
    syncPlayPauseUi();
  }
}

function pauseQuranAudio() {
  if (!qEls.quranAudioEl) return;
  qEls.quranAudioEl.pause();
  qState.isPlaying = false;
  syncPlayPauseUi();
}

function handleAyahEnded() {
  if (!qState.currentSurahData) return;
  const current = qState.playingAyah || 1;
  const total = qState.currentSurahData.meta.numberOfAyahs;

  // Per-ayah Hifz repeat
  if (qState.repeatPerAyah === 0 || (qState.repeatCounter + 1) < qState.repeatPerAyah) {
    qState.repeatCounter += 1;
    void playAyah(current, { resetRepeat: false });
    return;
  }

  // Range loop check
  if (qState.loopFrom && qState.loopTo && qState.loopTo >= qState.loopFrom) {
    if (current < qState.loopTo) {
      void playAyah(current + 1, { resetRepeat: true });
    } else {
      void playAyah(qState.loopFrom, { resetRepeat: true });
    }
    return;
  }

  // Advance to next ayah
  if (current < total) {
    void playAyah(current + 1, { resetRepeat: true });
    return;
  }

  // End of Surah
  if (qState.autoNextSurah && qState.surahNumber < 114) {
    void loadSurah(qState.surahNumber + 1, 1, { autoplay: true });
    return;
  }

  qState.isPlaying = false;
  syncPlayPauseUi();
}

function syncLoopUi() {
  const active = Boolean(qState.loopFrom && qState.loopTo);
  if (qEls.quranLoopBadge) {
    qEls.quranLoopBadge.classList.toggle("is-hidden", !active);
    if (active) qEls.quranLoopBadge.textContent = `⟳ ${qState.loopFrom}–${qState.loopTo}`;
  }
  qEls.quranHifzToggleBtn?.classList.toggle("is-active", active || qState.repeatPerAyah !== 1);
  if (qState.playingAyah) updatePlayerHeader(qState.surahNumber, qState.playingAyah);
}

// --- Global Quran Search ---
function openSearchModal() {
  qEls.quranSearchBackdrop?.classList.remove("is-hidden");
  qEls.quranSearchBackdrop?.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => {
    qEls.quranSearchModal?.classList.add("is-open");
    qEls.quranSearchInput?.focus();
  });
}

function closeSearchModal() {
  qEls.quranSearchModal?.classList.remove("is-open");
  window.setTimeout(() => {
    qEls.quranSearchBackdrop?.classList.add("is-hidden");
    qEls.quranSearchBackdrop?.setAttribute("aria-hidden", "true");
  }, 150);
}

async function runQuranSearch(event) {
  event?.preventDefault();
  const keyword = (qEls.quranSearchInput?.value || "").trim();
  if (!keyword || !qEls.quranSearchResults) return;
  const scope = qEls.quranSearchScopeSelect?.value === "current" ? String(qState.surahNumber) : "all";
  const edition = qEls.quranSearchLangSelect?.value || "quran-simple-clean";
  const cleanKw = edition.startsWith("quran-") ? stripDiacritics(keyword) : keyword;

  qEls.quranSearchResults.innerHTML = `<div class="quran-search-loading"><span class="spinner dark-spinner"></span></div>`;
  try {
    const data = await fetchAlQuranJson(`/search/${encodeURIComponent(cleanKw)}/${scope}/${encodeURIComponent(edition)}`);
    const matches = Array.isArray(data?.matches) ? data.matches.slice(0, 60) : [];
    qEls.quranSearchResults.replaceChildren();
    if (!matches.length) {
      qEls.quranSearchResults.innerHTML = `<div class="quran-sidebar-empty">No matching verses found.</div>`;
      return;
    }
    const countBar = document.createElement("div");
    countBar.className = "quran-search-count";
    countBar.textContent = `${data.count || matches.length} results${(data.count || 0) > 60 ? " (showing first 60)" : ""}`;
    qEls.quranSearchResults.appendChild(countBar);

    for (const m of matches) {
      const sNum = m.surah?.number || 1;
      const aNum = m.numberInSurah || 1;
      const row = document.createElement("button");
      row.type = "button";
      row.className = "quran-search-hit";
      const rtl = edition.startsWith("quran-") || edition.startsWith("ur.") || edition.startsWith("ar.");
      row.innerHTML = `
        <strong>${escapeHtml(m.surah?.name || "")} (${sNum}:${aNum})</strong>
        <p dir="${rtl ? "rtl" : "ltr"}">${escapeHtml(m.text || "")}</p>
      `;
      row.addEventListener("click", () => {
        closeSearchModal();
        void loadSurah(sNum, aNum);
      });
      qEls.quranSearchResults.appendChild(row);
    }
  } catch (err) {
    qEls.quranSearchResults.innerHTML = `<div class="quran-sidebar-empty">No matches or search error (${escapeHtml(err?.message || "")}).</div>`;
  }
}

// --- Personal Reflections / Notes Modal ---
function openNoteModal(meta, ayah) {
  const key = `${meta.number}:${ayah.numberInSurah}`;
  qState.editingNoteKey = key;
  qState.editingNoteMeta = { surah: meta.number, ayah: ayah.numberInSurah, snippet: ayah.arabic };
  if (qEls.quranNoteVersePreview) {
    qEls.quranNoteVersePreview.textContent = `${meta.name} (${key}) — ${ayah.arabic}`;
  }
  const existing = qState.notes?.[key]?.text || "";
  if (qEls.quranNoteTextarea) qEls.quranNoteTextarea.value = existing;
  qEls.quranDeleteNoteBtn?.classList.toggle("is-hidden", !existing);
  qEls.quranNoteBackdrop?.classList.remove("is-hidden");
  qEls.quranNoteBackdrop?.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => {
    qEls.quranNoteModal?.classList.add("is-open");
    qEls.quranNoteTextarea?.focus();
  });
}

function closeNoteModal() {
  qEls.quranNoteModal?.classList.remove("is-open");
  window.setTimeout(() => {
    qEls.quranNoteBackdrop?.classList.add("is-hidden");
    qEls.quranNoteBackdrop?.setAttribute("aria-hidden", "true");
  }, 150);
}

function exportReflectionsMarkdown() {
  const entries = Object.entries(qState.notes || {});
  if (!entries.length) {
    qToast("No reflections to export yet.", "warning");
    return;
  }
  const lines = [
    "---",
    'title: "Quran Tadabbur & Reflections"',
    `exported: ${new Date().toISOString().slice(0, 10)}`,
    "tags: [quran, tadabbur, mutalaah]",
    "---",
    "",
    "# Quran Reflections (تدبرات القرآن)",
    "",
  ];
  for (const [key, note] of entries) {
    const s = SURAHS_META[(note.surah || 1) - 1] || SURAHS_META[0];
    lines.push(`## ${s.name} — ${s.englishName} (${key})`, "");
    if (note.snippet) lines.push(`> ${note.snippet}`, "");
    lines.push(note.text || "", "", "---", "");
  }
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "mutalaah-quran-reflections.md";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  qToast("Exported mutalaah-quran-reflections.md", "success");
}

// --- Optional Mutalaah AI AI Linguistic I'rab & Tafsir Helper ---
function closeAiModal() {
  qEls.quranAiModal?.classList.remove("is-open");
  window.setTimeout(() => {
    qEls.quranAiBackdrop?.classList.add("is-hidden");
    qEls.quranAiBackdrop?.setAttribute("aria-hidden", "true");
  }, 150);
}

async function openAiAyahStudy(meta, ayah) {
  qState.currentAiAyah = { meta, ayah };
  qState.currentAiMarkdown = "";
  qEls.quranAiLoading?.classList.remove("is-hidden");
  qEls.quranAiError?.classList.add("is-hidden");
  qEls.quranAiContent?.classList.add("is-hidden");
  if (qEls.quranAiSaveNoteBtn) qEls.quranAiSaveNoteBtn.disabled = true;

  qEls.quranAiBackdrop?.classList.remove("is-hidden");
  qEls.quranAiBackdrop?.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => qEls.quranAiModal?.classList.add("is-open"));

  const cfg = window.__mutalaahBridge?.getGeminiConfig?.() || { apiKey: "", model: "gpt-4.1-mini", configured: false };
  const lang = getLang();
  const outLang = lang === "ur" ? "Urdu (اردو) with Arabic grammatical terms" : lang === "ar" ? "Arabic (العربية الفصحى)" : "English with Arabic grammatical terms";

  const prompt = `You are a classical Arabic & Quranic philology teacher.
Analyze Surah ${meta.englishName} (${meta.name}), Ayah ${meta.number}:${ayah.numberInSurah}:
"${ayah.arabic}"

Respond in ${outLang} using clean structured sections:
1. **المعنى الإجمالي / Core Meaning**: Clear concise explanation grounded in classical tafsir (Ibn Kathir / Al-Sa'di / Al-Muyassar).
2. **المفردات والجذور / Key Roots & Vocabulary**: 3–6 key Arabic words with their triliteral root (الجذر), morphological pattern (الوزن), and nuance.
3. **الإعراب والتركيب / Key I'rab & Syntax**: Concise grammatical analysis of the main clauses.
4. **لمسة بلاغية وتدبر / Rhetorical Gem & Reflection**: One concise Balaghah insight or practical reflection.`;

  const rawModel = String(cfg.model || "").trim();
  const model = !rawModel || /^(?:gemini|gemma)/i.test(rawModel) ? "gpt-4.1-mini" : rawModel;
  const hasBrowserKey = Boolean(String(cfg.apiKey || "").trim());
  const endpoint = hasBrowserKey
    ? "https://api.openai.com/v1/chat/completions"
    : "/api/openai/generate";
  const contents = [{ role: "user", parts: [{ text: prompt }] }];
  const generationConfig = { maxOutputTokens: 1400 };
  const body = hasBrowserKey
    ? { model, messages: [{ role: "user", content: prompt }], max_completion_tokens: 1400 }
    : { model, contents, generation_config: generationConfig };

  try {
    const res = await apiFetch(endpoint, {
      method: "POST",
      headers: hasBrowserKey
        ? { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey.trim()}` }
        : { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(aiRequestError(res.status));
    }
    const choiceText = typeof payload?.choices?.[0]?.message?.content === "string"
      ? payload.choices[0].message.content.trim()
      : "";
    const candText = payload?.candidates?.[0]?.content?.parts?.map((p) => p?.text || "").join("").trim() || "";
    const raw = choiceText || candText || String(payload?.text || "").trim();
    if (!raw) throw new Error("Empty response from Mutalaah AI.");
    qState.currentAiMarkdown = raw;

    // Render clean formatted paragraphs
    const formatted = escapeHtml(raw)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\n{2,}/g, "</p><p>")
      .replace(/\n/g, "<br/>");
    if (qEls.quranAiContent) {
      qEls.quranAiContent.dir = lang === "en" ? "ltr" : "rtl";
      qEls.quranAiContent.innerHTML = `
        <div class="quran-ai-verse-banner" dir="rtl" lang="ar">${escapeHtml(ayah.arabic)} ﴿${toArabicDigits(ayah.numberInSurah)}﴾</div>
        <div class="quran-ai-body"><p>${formatted}</p></div>
      `;
    }
    qEls.quranAiLoading?.classList.add("is-hidden");
    qEls.quranAiContent?.classList.remove("is-hidden");
    if (qEls.quranAiSaveNoteBtn) qEls.quranAiSaveNoteBtn.disabled = false;
  } catch (err) {
    qEls.quranAiLoading?.classList.add("is-hidden");
    if (qEls.quranAiError) {
      qEls.quranAiError.textContent = publicServiceMessage(err?.message, "Could not analyze this Ayah.");
      qEls.quranAiError.classList.remove("is-hidden");
    }
  }
}

function fmtSec(s) {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}

export function initQuranSpace() {
  if (qState.initialized) return;
  queryQuranEls();
  if (!qEls.quranScreen) return;
  qState.initialized = true;

  applyQuranTypographyVars();
  applyQuranLabels();
  syncLoopUi();

  // Navigation & drawers
  qEls.quranBackBtn?.addEventListener("click", () => {
    pauseQuranAudio();
    stopWordAudio();
    window.__mutalaahBridge?.returnHomeFromQuran?.();
  });

  qEls.quranSidebarToggleBtn?.addEventListener("click", () => {
    const open = qEls.quranSidebar?.classList.toggle("is-open");
    qEls.quranSidebarOverlay?.classList.toggle("is-hidden", !open);
  });
  qEls.quranSidebarOverlay?.addEventListener("click", closeMobileSidebar);

  document.querySelectorAll(".quran-sidebar-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      qState.sidebarTab = btn.dataset.qtab || "surahs";
      renderSidebarList();
    });
  });

  qEls.quranSurahSearch?.addEventListener("input", renderSidebarList);
  qEls.quranContinueCard?.addEventListener("click", () => {
    closeMobileSidebar();
    void loadSurah(qState.surahNumber, qState.lastAyah);
  });

  // View modes & Word-by-word
  qEls.quranViewStudyBtn?.addEventListener("click", () => {
    qState.viewMode = "study";
    qSet("viewMode", "study");
    hideMushafQuickBar();
    renderCurrentSurah();
  });
  qEls.quranViewMushafBtn?.addEventListener("click", () => {
    qState.viewMode = "mushaf";
    qSet("viewMode", "mushaf");
    renderCurrentSurah();
  });
  qEls.quranWbwBtn?.addEventListener("click", () => {
    qState.wbwEnabled = !qState.wbwEnabled;
    qSet("wbwEnabled", qState.wbwEnabled);
    if (qState.wbwEnabled && qState.viewMode !== "study") {
      qState.viewMode = "study";
      qSet("viewMode", "study");
    }
    qEls.quranWbwBtn.classList.toggle("is-active", qState.wbwEnabled);
    if (qState.wbwEnabled && !qState.currentWbw) {
      void loadWbwForCurrentSurah();
    } else {
      renderCurrentSurah();
    }
  });

  qEls.quranLookupModeBtn?.addEventListener("click", () => {
    qState.lookupMode = !qState.lookupMode;
    qSet("lookupMode", qState.lookupMode);
    syncQuranLookupUi();
    const d = qDict();
    qToast(qState.lookupMode ? d.lookupToastOn : d.lookupToastOff, "info");
  });

  qEls.quranDictBtn?.addEventListener("click", () => {
    qEls.quranSettingsDrawer?.classList.add("is-hidden");
    window.__mutalaahBridge?.openDictionary?.({ filter: "quran" });
  });

  window.addEventListener("mutalaah:dictionary-change", refreshQuranSavedWordMarks);

  // Settings drawer & Theme button
  qEls.quranSettingsBtn?.addEventListener("click", () => {
    qEls.quranSettingsDrawer?.classList.toggle("is-hidden");
  });
  qEls.quranHifzToggleBtn?.addEventListener("click", () => {
    qEls.quranSettingsDrawer?.classList.remove("is-hidden");
    qEls.quranRepeatSelect?.scrollIntoView({ behavior: "smooth", block: "center" });
  });
  qEls.quranCloseSettingsBtn?.addEventListener("click", () => {
    qEls.quranSettingsDrawer?.classList.add("is-hidden");
  });
  qEls.quranThemeBtn?.addEventListener("click", () => {
    window.__mutalaahBridge?.openThemes?.();
  });

  // Settings bindings
  const onReciterChange = (val) => {
    qState.reciterId = val;
    qSet("reciterId", val);
    if (qEls.quranReciterSelect) qEls.quranReciterSelect.value = val;
    if (qEls.quranQuickReciterSelect) qEls.quranQuickReciterSelect.value = val;
    if (qState.playingAyah) {
      updatePlayerHeader(qState.surahNumber, qState.playingAyah);
      if (qState.isPlaying) void playAyah(qState.playingAyah, { resetRepeat: false });
    }
  };
  qEls.quranReciterSelect?.addEventListener("change", (e) => onReciterChange(e.target.value));
  qEls.quranQuickReciterSelect?.addEventListener("change", (e) => onReciterChange(e.target.value));

  qEls.quranPrimaryTransSelect?.addEventListener("change", (e) => {
    qState.primaryTrans = e.target.value;
    qSet("primaryTrans", qState.primaryTrans);
    void loadSurah(qState.surahNumber, qState.lastAyah);
  });
  qEls.quranSecondaryTransSelect?.addEventListener("change", (e) => {
    qState.secondaryTrans = e.target.value;
    qSet("secondaryTrans", qState.secondaryTrans);
    void loadSurah(qState.surahNumber, qState.lastAyah);
  });
  qEls.quranTafsirSelect?.addEventListener("change", (e) => {
    qState.tafsirId = e.target.value;
    qSet("tafsirId", qState.tafsirId);
    void loadSurah(qState.surahNumber, qState.lastAyah);
  });
  qEls.quranScriptSelect?.addEventListener("change", (e) => {
    qState.scriptId = e.target.value;
    qSet("scriptId", qState.scriptId);
    void loadSurah(qState.surahNumber, qState.lastAyah);
  });
  qEls.quranFontSelect?.addEventListener("change", (e) => {
    qState.fontFamily = e.target.value;
    qSet("fontFamily", qState.fontFamily);
    applyQuranTypographyVars();
  });
  qEls.quranFontSizeRange?.addEventListener("input", (e) => {
    qState.fontSize = Number(e.target.value) || 32;
    qSet("fontSize", qState.fontSize);
    if (qEls.quranFontSizeOut) qEls.quranFontSizeOut.textContent = `${qState.fontSize}px`;
    applyQuranTypographyVars();
  });
  qEls.quranAutoScrollToggle?.addEventListener("change", (e) => {
    qState.autoScroll = e.target.checked;
    qSet("autoScroll", qState.autoScroll);
  });
  qEls.quranAutoNextToggle?.addEventListener("change", (e) => {
    qState.autoNextSurah = e.target.checked;
    qSet("autoNextSurah", qState.autoNextSurah);
  });
  qEls.quranRepeatSelect?.addEventListener("change", (e) => {
    qState.repeatPerAyah = Number(e.target.value);
    qSet("repeatPerAyah", qState.repeatPerAyah);
    qState.repeatCounter = 0;
    syncLoopUi();
  });
  qEls.quranApplyLoopBtn?.addEventListener("click", () => {
    const maxA = qState.currentSurahData?.meta?.numberOfAyahs || 1;
    const from = Math.max(1, Math.min(maxA, Number(qEls.quranLoopFromInput?.value) || 1));
    const to = Math.max(from, Math.min(maxA, Number(qEls.quranLoopToInput?.value) || from));
    qState.loopFrom = from;
    qState.loopTo = to;
    syncLoopUi();
    void playAyah(from);
  });
  qEls.quranClearLoopBtn?.addEventListener("click", () => {
    qState.loopFrom = null;
    qState.loopTo = null;
    qState.repeatPerAyah = 1;
    qSet("repeatPerAyah", 1);
    if (qEls.quranRepeatSelect) qEls.quranRepeatSelect.value = "1";
    syncLoopUi();
  });

  // Audio player controls
  qEls.quranPlayPauseBtn?.addEventListener("click", () => {
    if (qState.isPlaying) {
      pauseQuranAudio();
    } else if (qState.playingAyah && qEls.quranAudioEl?.src) {
      void qEls.quranAudioEl.play().then(() => {
        qState.isPlaying = true;
        syncPlayPauseUi();
      }).catch(() => void playAyah(qState.playingAyah || qState.lastAyah || 1));
    } else {
      void playAyah(qState.lastAyah || 1);
    }
  });
  qEls.quranPrevAyahBtn?.addEventListener("click", () => {
    const cur = qState.playingAyah || qState.lastAyah || 1;
    if (cur > 1) void playAyah(cur - 1);
    else if (qState.surahNumber > 1) void loadSurah(qState.surahNumber - 1, 1, { autoplay: true });
  });
  qEls.quranNextAyahBtn?.addEventListener("click", () => {
    const cur = qState.playingAyah || qState.lastAyah || 1;
    const total = qState.currentSurahData?.meta?.numberOfAyahs || 1;
    if (cur < total) void playAyah(cur + 1);
    else if (qState.surahNumber < 114) void loadSurah(qState.surahNumber + 1, 1, { autoplay: true });
  });
  qEls.quranSpeedSelect?.addEventListener("change", (e) => {
    qState.playbackSpeed = Number(e.target.value) || 1;
    qSet("playbackSpeed", qState.playbackSpeed);
    if (qEls.quranAudioEl) qEls.quranAudioEl.playbackRate = qState.playbackSpeed;
  });

  qEls.quranAudioEl?.addEventListener("ended", handleAyahEnded);
  qEls.quranAudioEl?.addEventListener("timeupdate", () => {
    const a = qEls.quranAudioEl;
    if (!a) return;
    if (qEls.quranCurrTime) qEls.quranCurrTime.textContent = fmtSec(a.currentTime);
    if (Number.isFinite(a.duration) && a.duration > 0) {
      if (qEls.quranDurTime) qEls.quranDurTime.textContent = fmtSec(a.duration);
      if (qEls.quranSeekBar && !qEls.quranSeekBar.matches(":active")) {
        qEls.quranSeekBar.max = String(a.duration);
        qEls.quranSeekBar.value = String(a.currentTime);
      }
    }
  });
  qEls.quranSeekBar?.addEventListener("input", () => {
    if (qEls.quranAudioEl) qEls.quranAudioEl.currentTime = Number(qEls.quranSeekBar.value) || 0;
  });
  qEls.quranAudioEl?.addEventListener("error", () => {
    const a = qEls.quranAudioEl;
    if (!a) return;
    if (a.dataset.triedFallback !== "true" && a.dataset.fallbackUrl && a.dataset.fallbackUrl !== a.src) {
      a.dataset.triedFallback = "true";
      a.src = a.dataset.fallbackUrl;
      void a.play().catch(() => {
        qState.isPlaying = false;
        syncPlayPauseUi();
      });
    } else {
      qState.isPlaying = false;
      syncPlayPauseUi();
      qToast("Could not stream recitation audio for this verse.", "warning");
    }
  });

  // Mushaf Quick Bar actions
  qEls.quranMushafQuickPlay?.addEventListener("click", () => {
    const aNum = Number(qEls.quranMushafQuickBar?.dataset.ayah) || 1;
    void playAyah(aNum);
  });
  qEls.quranMushafQuickTafsir?.addEventListener("click", () => {
    const aNum = Number(qEls.quranMushafQuickBar?.dataset.ayah) || 1;
    const ayah = qState.currentSurahData?.ayahs?.find((a) => a.numberInSurah === aNum);
    if (ayah && qEls.quranMushafQuickTrans) {
      qEls.quranMushafQuickTrans.textContent = ayah.tafsir || ayah.trans1 || "";
      qEls.quranMushafQuickTrans.dir = "rtl";
    }
  });
  qEls.quranMushafQuickBookmark?.addEventListener("click", () => {
    const aNum = Number(qEls.quranMushafQuickBar?.dataset.ayah) || 1;
    const ayah = qState.currentSurahData?.ayahs?.find((a) => a.numberInSurah === aNum);
    if (ayah) {
      toggleBookmark(qState.surahNumber, aNum, ayah.arabic);
      qEls.quranMushafQuickBookmark.classList.toggle("is-active", isBookmarked(qState.surahNumber, aNum));
    }
  });
  qEls.quranMushafQuickClose?.addEventListener("click", hideMushafQuickBar);

  // Search Modal
  qEls.quranSearchOpenBtn?.addEventListener("click", openSearchModal);
  qEls.quranCloseSearchBtn?.addEventListener("click", closeSearchModal);
  qEls.quranSearchBackdrop?.addEventListener("click", (e) => {
    if (e.target === qEls.quranSearchBackdrop) closeSearchModal();
  });
  qEls.quranSearchForm?.addEventListener("submit", runQuranSearch);

  // Reflections Modal
  qEls.quranCloseNoteBtn?.addEventListener("click", closeNoteModal);
  qEls.quranNoteBackdrop?.addEventListener("click", (e) => {
    if (e.target === qEls.quranNoteBackdrop) closeNoteModal();
  });
  qEls.quranSaveNoteBtn?.addEventListener("click", () => {
    if (!qState.editingNoteKey) return;
    const txt = (qEls.quranNoteTextarea?.value || "").trim();
    if (txt) {
      qState.notes[qState.editingNoteKey] = {
        ...qState.editingNoteMeta,
        text: txt,
        updatedAt: new Date().toISOString(),
      };
    } else {
      delete qState.notes[qState.editingNoteKey];
    }
    qSet("notes", qState.notes);
    closeNoteModal();
    renderSidebarList();
    renderCurrentSurah();
    qToast("Saved reflection.", "success");
  });
  qEls.quranDeleteNoteBtn?.addEventListener("click", () => {
    if (!qState.editingNoteKey) return;
    delete qState.notes[qState.editingNoteKey];
    qSet("notes", qState.notes);
    closeNoteModal();
    renderSidebarList();
    renderCurrentSurah();
  });
  qEls.quranExportNotesBtn?.addEventListener("click", exportReflectionsMarkdown);

  // AI Ayah Modal
  qEls.quranCloseAiBtn?.addEventListener("click", closeAiModal);
  qEls.quranAiBackdrop?.addEventListener("click", (e) => {
    if (e.target === qEls.quranAiBackdrop) closeAiModal();
  });
  qEls.quranAiSaveNoteBtn?.addEventListener("click", () => {
    if (!qState.currentAiAyah || !qState.currentAiMarkdown) return;
    const { meta, ayah } = qState.currentAiAyah;
    const key = `${meta.number}:${ayah.numberInSurah}`;
    const prev = qState.notes[key]?.text ? `${qState.notes[key].text}\n\n---\n` : "";
    qState.notes[key] = {
      surah: meta.number,
      ayah: ayah.numberInSurah,
      snippet: ayah.arabic,
      text: `${prev}${qState.currentAiMarkdown}`,
      updatedAt: new Date().toISOString(),
    };
    qSet("notes", qState.notes);
    closeAiModal();
    renderSidebarList();
    renderCurrentSurah();
    qToast("Saved AI analysis to Reflections.", "success");
  });

  // Sync with Mutalaah language change & Quran open event
  window.addEventListener("mutalaah:langchange", applyQuranLabels);
  window.addEventListener("mutalaah:quran-open", () => {
    applyQuranLabels();
    if (!qState.currentSurahData) {
      void loadSurah(qState.surahNumber, qState.lastAyah);
    }
  });

  // Scoped keyboard shortcuts (ONLY active when Quran screen is visible)
  window.addEventListener("keydown", (event) => {
    if (!qEls.quranScreen || qEls.quranScreen.classList.contains("is-hidden")) return;
    const tag = document.activeElement?.tagName;
    const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(tag);
    if (event.key === "Escape") {
      const lookupBd = document.querySelector("#lookupBackdrop");
      if (lookupBd && !lookupBd.classList.contains("is-hidden")) {
        document.querySelector("#closeLookupButton")?.click();
        return;
      }
      const dictPanel = document.querySelector("#dictionaryPanel");
      if (dictPanel && !dictPanel.classList.contains("is-hidden")) {
        dictPanel.classList.add("is-hidden");
        return;
      }
      if (!qEls.quranAiBackdrop?.classList.contains("is-hidden")) { closeAiModal(); return; }
      if (!qEls.quranNoteBackdrop?.classList.contains("is-hidden")) { closeNoteModal(); return; }
      if (!qEls.quranSearchBackdrop?.classList.contains("is-hidden")) { closeSearchModal(); return; }
      if (!qEls.quranSettingsDrawer?.classList.contains("is-hidden")) { qEls.quranSettingsDrawer.classList.add("is-hidden"); return; }
      closeMobileSidebar();
      return;
    }
    if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "Space") {
      event.preventDefault();
      qEls.quranPlayPauseBtn?.click();
    } else if (event.code === "ArrowRight") {
      qEls.quranNextAyahBtn?.click();
    } else if (event.code === "ArrowLeft") {
      qEls.quranPrevAyahBtn?.click();
    }
  });
}
