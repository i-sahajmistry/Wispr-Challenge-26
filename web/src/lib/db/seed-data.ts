// Demo catalogue for "Gupta Kirana Store, Lucknow". Prices are illustrative late-2026 retail
// prices in rupees (converted to paise when seeding). Aliases are what shoppers actually say.
//
// pop:  relative popularity (how often it lands in a bill)
// qty:  typical quantities per bill, in the product's unit
// min:  minimum stock before the low-stock alert
// cover: days of sales to stock up to when restocking

export type SeedProduct = {
  name: string;
  aliases: string[];
  category: string;
  unit: "kg" | "litre" | "packet" | "piece" | "bottle" | "dozen";
  buy: number;
  sell: number;
  min: number;
  pop: number;
  qty: number[];
  supplier: SupplierKey;
  cover?: number;
  festive?: boolean; // sells more in the Diwali weeks
};

export type SupplierKey = "sharma" | "agarwal" | "amul" | "fmcg" | "snacks";

export const STORE = { name: "Gupta Kirana Store", city: "Lucknow", phone: "+91 98390 12345", preferredLanguage: "hi-IN" };

export const SUPPLIERS: Record<SupplierKey, { name: string; phone: string; address: string; visitDays: number[]; creditDays: number }> = {
  // visitDays: 0 = Sunday ... 6 = Saturday. creditDays: bill due this many days after delivery.
  sharma: { name: "Sharma Traders", phone: "+91 94150 22331", address: "Aminabad, Lucknow", visitDays: [1, 4], creditDays: 7 },
  agarwal: { name: "Agarwal Wholesale", phone: "+91 98391 40876", address: "Yahiyaganj, Lucknow", visitDays: [3], creditDays: 15 },
  amul: { name: "Amul Distributor (Kapoor Agencies)", phone: "+91 99350 61200", address: "Alambagh, Lucknow", visitDays: [0, 1, 2, 3, 4, 5, 6], creditDays: 0 },
  fmcg: { name: "Verma FMCG Distributors", phone: "+91 97920 55418", address: "Chowk, Lucknow", visitDays: [2, 5], creditDays: 10 },
  snacks: { name: "Lucknow Snacks & Beverages", phone: "+91 90055 73021", address: "Indira Nagar, Lucknow", visitDays: [6], creditDays: 7 },
};

export const PRODUCTS: SeedProduct[] = [
  // Staples (loose, by kg)
  { name: "Aata (loose)", aliases: ["aata", "atta", "gehun ka aata", "आटा", "flour"], category: "Staples", unit: "kg", buy: 34, sell: 42, min: 15, pop: 9, qty: [1, 2, 5, 5, 10], supplier: "sharma", cover: 10 },
  { name: "Aashirvaad Aata 5kg", aliases: ["aashirvaad", "ashirwad aata", "packet aata"], category: "Staples", unit: "packet", buy: 262, sell: 285, min: 6, pop: 3, qty: [1], supplier: "agarwal" },
  { name: "Chawal (Sona Masoori, loose)", aliases: ["chawal", "rice", "चावल", "sona masoori"], category: "Staples", unit: "kg", buy: 45, sell: 56, min: 15, pop: 7, qty: [1, 2, 2, 5], supplier: "sharma", cover: 10 },
  { name: "India Gate Basmati 1kg", aliases: ["basmati", "basmati chawal", "india gate"], category: "Staples", unit: "packet", buy: 128, sell: 145, min: 5, pop: 2, qty: [1, 1, 2], supplier: "agarwal", festive: true },
  { name: "Cheeni (loose)", aliases: ["cheeni", "chini", "sugar", "चीनी", "shakkar"], category: "Staples", unit: "kg", buy: 42, sell: 48, min: 12, pop: 9, qty: [0.5, 1, 1, 2, 5], supplier: "sharma", cover: 8, festive: true },
  { name: "Toor Dal (loose)", aliases: ["arhar dal", "toor dal", "tuvar dal", "दाल", "dal"], category: "Staples", unit: "kg", buy: 134, sell: 160, min: 8, pop: 6, qty: [0.5, 1, 1, 2], supplier: "sharma" },
  { name: "Moong Dal (loose)", aliases: ["moong dal", "moong"], category: "Staples", unit: "kg", buy: 104, sell: 128, min: 5, pop: 3, qty: [0.5, 1], supplier: "sharma" },
  { name: "Chana Dal (loose)", aliases: ["chana dal", "chane ki dal"], category: "Staples", unit: "kg", buy: 77, sell: 95, min: 5, pop: 3, qty: [0.5, 1], supplier: "sharma", festive: true },
  { name: "Besan (loose)", aliases: ["besan", "gram flour", "बेसन"], category: "Staples", unit: "kg", buy: 79, sell: 98, min: 5, pop: 3, qty: [0.5, 1], supplier: "sharma", festive: true },
  { name: "Poha (loose)", aliases: ["poha", "chivda"], category: "Staples", unit: "kg", buy: 49, sell: 62, min: 4, pop: 2, qty: [0.5, 1], supplier: "sharma" },
  { name: "Suji (loose)", aliases: ["suji", "sooji", "rava"], category: "Staples", unit: "kg", buy: 38, sell: 48, min: 4, pop: 2, qty: [0.5, 1], supplier: "sharma", festive: true },
  { name: "Maida (loose)", aliases: ["maida", "मैदा"], category: "Staples", unit: "kg", buy: 32, sell: 40, min: 4, pop: 2, qty: [0.5, 1, 2], supplier: "sharma", festive: true },

  // Oil and ghee
  { name: "Fortune Mustard Oil 1L", aliases: ["sarson ka tel", "mustard oil", "fortune tel", "tel", "सरसों का तेल"], category: "Oil & Ghee", unit: "bottle", buy: 168, sell: 185, min: 8, pop: 6, qty: [1, 1, 2], supplier: "agarwal", festive: true },
  { name: "Fortune Refined Oil 1L", aliases: ["refined", "refined oil", "soyabean oil"], category: "Oil & Ghee", unit: "packet", buy: 142, sell: 158, min: 6, pop: 3, qty: [1, 2], supplier: "agarwal", festive: true },
  { name: "Amul Ghee 1L", aliases: ["ghee", "desi ghee", "amul ghee", "घी"], category: "Oil & Ghee", unit: "packet", buy: 598, sell: 650, min: 3, pop: 1.5, qty: [1], supplier: "amul", cover: 6, festive: true },

  // Dairy and bakery (restocked daily)
  { name: "Amul Taaza Milk 500ml", aliases: ["doodh", "milk", "taaza", "दूध", "amul doodh"], category: "Dairy", unit: "packet", buy: 26, sell: 28, min: 8, pop: 14, qty: [1, 2, 2, 4], supplier: "amul", cover: 1.5 },
  { name: "Amul Gold Milk 500ml", aliases: ["gold doodh", "full cream milk", "amul gold"], category: "Dairy", unit: "packet", buy: 32, sell: 34, min: 4, pop: 7, qty: [1, 2], supplier: "amul", cover: 1.5 },
  { name: "Amul Dahi 400g", aliases: ["dahi", "curd", "दही"], category: "Dairy", unit: "packet", buy: 32, sell: 35, min: 6, pop: 4, qty: [1, 1, 2], supplier: "amul", cover: 2 },
  { name: "Amul Paneer 200g", aliases: ["paneer", "पनीर"], category: "Dairy", unit: "packet", buy: 82, sell: 90, min: 4, pop: 2.5, qty: [1, 1, 2], supplier: "amul", cover: 2, festive: true },
  { name: "Amul Butter 100g", aliases: ["butter", "makhan", "amul butter"], category: "Dairy", unit: "packet", buy: 57, sell: 62, min: 5, pop: 2.5, qty: [1], supplier: "amul", cover: 4 },
  { name: "Bread (Harvest Gold)", aliases: ["bread", "double roti", "ब्रेड"], category: "Dairy", unit: "packet", buy: 40, sell: 45, min: 3, pop: 6, qty: [1, 1, 2], supplier: "amul", cover: 1.5 },
  { name: "Eggs", aliases: ["anda", "ande", "egg", "अंडा"], category: "Dairy", unit: "piece", buy: 6, sell: 7, min: 30, pop: 4, qty: [6, 6, 12], supplier: "amul", cover: 3 },

  // Snacks and biscuits
  { name: "Maggi Masala Noodles 70g", aliases: ["maggi", "noodles", "मैगी"], category: "Snacks", unit: "packet", buy: 13, sell: 15, min: 24, pop: 8, qty: [1, 2, 4, 4], supplier: "fmcg", cover: 7 },
  { name: "Parle-G Biscuit", aliases: ["parle g", "parle", "biscuit", "बिस्कुट"], category: "Snacks", unit: "packet", buy: 9, sell: 10, min: 24, pop: 8, qty: [1, 2, 3], supplier: "fmcg", cover: 7 },
  { name: "Britannia Good Day", aliases: ["good day", "britannia"], category: "Snacks", unit: "packet", buy: 26, sell: 30, min: 10, pop: 3, qty: [1, 2], supplier: "fmcg" },
  { name: "Lay's Chips", aliases: ["lays", "chips", "wafers"], category: "Snacks", unit: "packet", buy: 17, sell: 20, min: 15, pop: 5, qty: [1, 2, 3], supplier: "snacks", cover: 8 },
  { name: "Kurkure", aliases: ["kurkure"], category: "Snacks", unit: "packet", buy: 17, sell: 20, min: 15, pop: 4, qty: [1, 2], supplier: "snacks", cover: 8 },
  { name: "Haldiram Aloo Bhujia 200g", aliases: ["bhujia", "namkeen", "haldiram"], category: "Snacks", unit: "packet", buy: 47, sell: 55, min: 6, pop: 3, qty: [1, 2], supplier: "snacks", festive: true },
  { name: "Haldiram Soan Papdi 250g", aliases: ["soan papdi", "sohan papdi", "mithai"], category: "Snacks", unit: "packet", buy: 85, sell: 99, min: 4, pop: 1, qty: [1, 2], supplier: "snacks", festive: true },
  { name: "Cadbury Dairy Milk 50g", aliases: ["dairy milk", "chocolate", "cadbury"], category: "Snacks", unit: "piece", buy: 43, sell: 50, min: 10, pop: 2.5, qty: [1, 2], supplier: "fmcg", festive: true },

  // Beverages
  { name: "Tata Tea Premium 250g", aliases: ["chai patti", "tata tea", "tea", "chai", "चाय पत्ती"], category: "Beverages", unit: "packet", buy: 125, sell: 145, min: 6, pop: 4, qty: [1], supplier: "agarwal" },
  { name: "Red Label Tea 250g", aliases: ["red label", "brooke bond"], category: "Beverages", unit: "packet", buy: 120, sell: 140, min: 4, pop: 2, qty: [1], supplier: "agarwal" },
  { name: "Bru Instant Coffee 50g", aliases: ["coffee", "bru"], category: "Beverages", unit: "packet", buy: 95, sell: 110, min: 3, pop: 1, qty: [1], supplier: "fmcg" },
  { name: "Coca-Cola 750ml", aliases: ["coke", "cold drink", "coca cola"], category: "Beverages", unit: "bottle", buy: 39, sell: 45, min: 8, pop: 3, qty: [1, 2], supplier: "snacks", festive: true },
  { name: "Frooti 160ml", aliases: ["frooti", "mango drink"], category: "Beverages", unit: "packet", buy: 9, sell: 10, min: 15, pop: 3, qty: [1, 2, 4], supplier: "snacks" },
  { name: "Bisleri Water 1L", aliases: ["paani", "water bottle", "bisleri"], category: "Beverages", unit: "bottle", buy: 17, sell: 20, min: 12, pop: 3, qty: [1, 2], supplier: "snacks" },

  // Spices and salt
  { name: "Tata Salt 1kg", aliases: ["namak", "salt", "नमक", "tata namak"], category: "Spices", unit: "packet", buy: 25, sell: 28, min: 10, pop: 4, qty: [1, 1, 2], supplier: "agarwal" },
  { name: "Haldi Powder 100g", aliases: ["haldi", "turmeric", "हल्दी"], category: "Spices", unit: "packet", buy: 30, sell: 38, min: 6, pop: 2.5, qty: [1], supplier: "sharma" },
  { name: "Lal Mirch Powder 100g", aliases: ["mirch", "lal mirch", "chilli powder", "मिर्च"], category: "Spices", unit: "packet", buy: 35, sell: 45, min: 6, pop: 2.5, qty: [1], supplier: "sharma" },
  { name: "Dhaniya Powder 100g", aliases: ["dhaniya", "coriander powder"], category: "Spices", unit: "packet", buy: 26, sell: 34, min: 6, pop: 2, qty: [1], supplier: "sharma" },
  { name: "Jeera 100g", aliases: ["jeera", "zeera", "cumin"], category: "Spices", unit: "packet", buy: 54, sell: 70, min: 5, pop: 2, qty: [1], supplier: "sharma" },
  { name: "MDH Garam Masala 100g", aliases: ["garam masala", "mdh masala", "masala"], category: "Spices", unit: "packet", buy: 82, sell: 92, min: 4, pop: 1.5, qty: [1], supplier: "agarwal", festive: true },

  // Personal care
  { name: "Colgate Toothpaste 100g", aliases: ["colgate", "toothpaste", "manjan"], category: "Personal Care", unit: "piece", buy: 52, sell: 60, min: 6, pop: 2.5, qty: [1], supplier: "fmcg" },
  { name: "Lifebuoy Soap 100g", aliases: ["lifebuoy", "sabun", "soap", "साबुन"], category: "Personal Care", unit: "piece", buy: 33, sell: 38, min: 10, pop: 3, qty: [1, 2, 4], supplier: "fmcg" },
  { name: "Lux Soap 100g", aliases: ["lux"], category: "Personal Care", unit: "piece", buy: 36, sell: 42, min: 6, pop: 1.5, qty: [1, 2], supplier: "fmcg" },
  { name: "Clinic Plus Shampoo Sachet", aliases: ["shampoo", "sachet", "clinic plus"], category: "Personal Care", unit: "piece", buy: 1.6, sell: 2, min: 50, pop: 3, qty: [5, 10], supplier: "fmcg" },
  { name: "Parachute Coconut Oil 175ml", aliases: ["nariyal tel", "coconut oil", "parachute"], category: "Personal Care", unit: "bottle", buy: 76, sell: 88, min: 4, pop: 1.5, qty: [1], supplier: "fmcg" },

  // Household
  { name: "Surf Excel 1kg", aliases: ["surf", "surf excel", "washing powder", "detergent"], category: "Household", unit: "packet", buy: 120, sell: 140, min: 5, pop: 2.5, qty: [1], supplier: "fmcg", festive: true },
  { name: "Rin Bar", aliases: ["rin", "kapde dhone ka sabun"], category: "Household", unit: "piece", buy: 17, sell: 20, min: 10, pop: 2.5, qty: [1, 2], supplier: "fmcg" },
  { name: "Vim Bar", aliases: ["vim", "bartan ka sabun"], category: "Household", unit: "piece", buy: 17, sell: 20, min: 10, pop: 3, qty: [1, 2], supplier: "fmcg" },
  { name: "Harpic 500ml", aliases: ["harpic", "toilet cleaner"], category: "Household", unit: "bottle", buy: 90, sell: 105, min: 3, pop: 1, qty: [1], supplier: "fmcg", festive: true },
  { name: "Good Knight Refill", aliases: ["good knight", "machhar wali", "mosquito refill"], category: "Household", unit: "piece", buy: 66, sell: 77, min: 4, pop: 1.5, qty: [1], supplier: "fmcg" },
  { name: "Agarbatti (Cycle)", aliases: ["agarbatti", "incense"], category: "Household", unit: "packet", buy: 42, sell: 50, min: 5, pop: 1.5, qty: [1, 2], supplier: "agarwal", festive: true },
  { name: "Diya (clay, dozen)", aliases: ["diya", "deepak", "diye"], category: "Household", unit: "dozen", buy: 30, sell: 40, min: 0, pop: 0.2, qty: [1, 2], supplier: "agarwal", festive: true },
  { name: "Matchbox (Ship)", aliases: ["machis", "matchbox", "माचिस"], category: "Household", unit: "packet", buy: 9, sell: 10, min: 10, pop: 2, qty: [1], supplier: "agarwal" },

  // Dry fruits
  { name: "Kaju 250g", aliases: ["kaju", "cashew"], category: "Dry Fruits", unit: "packet", buy: 235, sell: 260, min: 3, pop: 0.6, qty: [1], supplier: "agarwal", festive: true },
  { name: "Kishmish 250g", aliases: ["kishmish", "raisins"], category: "Dry Fruits", unit: "packet", buy: 88, sell: 100, min: 3, pop: 0.6, qty: [1], supplier: "agarwal", festive: true },
];

// Ordering units (in the product's unit): what a supplier sells in one go. Others come singly.
export const PACK_SIZE: Record<string, number> = {
  "Aata (loose)": 25, "Chawal (Sona Masoori, loose)": 25, "Cheeni (loose)": 25, "Toor Dal (loose)": 5, "Moong Dal (loose)": 5,
  "Chana Dal (loose)": 5, "Besan (loose)": 5, "Poha (loose)": 5, "Suji (loose)": 5, "Maida (loose)": 5,
  "Fortune Mustard Oil 1L": 12, "Fortune Refined Oil 1L": 12, "Aashirvaad Aata 5kg": 4,
  "Amul Taaza Milk 500ml": 12, "Amul Gold Milk 500ml": 12, Eggs: 30, "Bread (Harvest Gold)": 6,
  "Maggi Masala Noodles 70g": 12, "Parle-G Biscuit": 24, "Britannia Good Day": 12, "Lay's Chips": 12, Kurkure: 12,
  "Frooti 160ml": 24, "Bisleri Water 1L": 12, "Coca-Cola 750ml": 6, "Tata Salt 1kg": 10,
  "Lifebuoy Soap 100g": 4, "Clinic Plus Shampoo Sachet": 16, "Rin Bar": 6, "Vim Bar": 6, "Matchbox (Ship)": 10,
};
// Days a delivery stays sellable (only the short ones matter).
export const SHELF_LIFE_DAYS: Record<string, number> = {
  "Amul Taaza Milk 500ml": 2, "Amul Gold Milk 500ml": 2, "Amul Dahi 400g": 7, "Amul Paneer 200g": 7, "Bread (Harvest Gold)": 4, Eggs: 14, "Amul Butter 100g": 90,
};
// Running out of these sends customers to another shop.
export const ESSENTIALS = [
  "Aata (loose)", "Chawal (Sona Masoori, loose)", "Cheeni (loose)", "Toor Dal (loose)", "Fortune Mustard Oil 1L",
  "Amul Taaza Milk 500ml", "Amul Gold Milk 500ml", "Bread (Harvest Gold)", "Eggs", "Tata Salt 1kg", "Tata Tea Premium 250g",
];

// Money: the drawer and bank on day one, and the shop's fixed monthly payments (rupees).
export const OPENING_CASH = { drawer: 8000, bank: 12000 };
export const FIXED_COSTS: { kind: "rent" | "salary" | "electricity"; title: string; amount: number; day: number }[] = [
  { kind: "rent", title: "Dukaan ka kiraya", amount: 9000, day: 1 },
  { kind: "salary", title: "Helper (Raju) ki salary", amount: 7500, day: 1 },
  { kind: "electricity", title: "Bijli ka bill", amount: 2600, day: 6 },
];
/** The owner's weekly take-home for the household, from the drawer on Sunday night. */
export const OWNER_WEEKLY_WITHDRAWAL = 9000;
/** A distributor scheme the owner took on a recent delivery: extra cartons that will sit for weeks. */
export const OVERSTOCK = { product: "Fortune Refined Oil 1L", supplier: "agarwal" as SupplierKey, atLeastDaysAgo: 7, qty: 132 };
/**
 * One-off money out of the bank that is neither a shop cost nor the owner's usual weekly take, so
 * neither profit nor the cash forecast's routine should count it.
 */
export const ONE_OFF_PAYMENTS = [
  { day: "2026-09-21", amount: 50000, note: "Mama ji ka udhaar wapas (dukaan ke maal ke liye liya tha)" },
  { day: "2026-10-12", amount: 18000, note: "Deep freezer (second hand)" },
  { day: "2026-11-06", amount: 55000, note: "Dhanteras pe sona (ghar ke liye)" },
];

// End the demo with these items below their minimum, so the low-stock alert has something to show.
export const LOW_AT_END = ["Cheeni (loose)", "Fortune Mustard Oil 1L", "Maggi Masala Noodles 70g", "Surf Excel 1kg"];

// Price changes during the demo period: [product, date it took effect, new buy, new sell] (rupees).
// Earlier sales keep the old price and cost, so profit history stays right.
export const PRICE_CHANGES: [string, string, number, number][] = [
  ["Fortune Mustard Oil 1L", "2026-10-15", 168, 185], // was 158 / 175 before
  ["Cheeni (loose)", "2026-11-01", 42, 48], // was 40 / 46 before
];
export const PRICE_BEFORE: Record<string, { buy: number; sell: number }> = {
  "Fortune Mustard Oil 1L": { buy: 158, sell: 175 },
  "Cheeni (loose)": { buy: 40, sell: 46 },
};

// No "Ramesh": the PRD demo adds him live. Two Mohans let the demo show "which Mohan?".
// habit: how they pay. visits: bills per week.
export type Habit = "cash" | "credit_regular" | "credit_slow" | "credit_overdue";
export const CUSTOMERS: { name: string; phone: string; habit: Habit; visits: number; aliases?: string[] }[] = [
  { name: "Sunita Verma", phone: "+91 98390 44120", habit: "credit_regular", visits: 4 },
  { name: "Mohan Lal", phone: "+91 94152 33018", habit: "credit_regular", visits: 3, aliases: ["mohan"] },
  { name: "Mohan Singh", phone: "+91 99191 70245", habit: "credit_overdue", visits: 2, aliases: ["mohan"] },
  { name: "Rajesh Tiwari", phone: "+91 98385 11902", habit: "credit_slow", visits: 3 },
  { name: "Anita Srivastava", phone: "+91 97944 28651", habit: "credit_regular", visits: 3 },
  { name: "Imran Khan", phone: "+91 90443 67390", habit: "credit_slow", visits: 2 },
  { name: "Pooja Mishra", phone: "+91 93359 80217", habit: "credit_regular", visits: 2 },
  { name: "Deepak Yadav", phone: "+91 88878 45126", habit: "credit_overdue", visits: 2 },
  { name: "Kavita Pandey", phone: "+91 98073 62514", habit: "credit_regular", visits: 2 },
  { name: "Sanjay Gupta", phone: "+91 94500 19374", habit: "credit_slow", visits: 2 },
  { name: "Neha Agarwal", phone: "+91 96284 50691", habit: "credit_regular", visits: 2 },
  { name: "Arvind Shukla", phone: "+91 99567 23840", habit: "credit_regular", visits: 1.5 },
  { name: "Farida Begum", phone: "+91 81150 76423", habit: "cash", visits: 3 },
  { name: "Vikas Saxena", phone: "+91 98899 31760", habit: "cash", visits: 2 },
  { name: "Ritu Singh", phone: "+91 97212 64098", habit: "cash", visits: 2 },
  { name: "Manoj Kumar", phone: "+91 95655 87012", habit: "cash", visits: 2 },
  { name: "Shabnam Ali", phone: "+91 90261 40388", habit: "cash", visits: 1.5 },
  { name: "Ajay Chaurasia", phone: "+91 98390 92645", habit: "cash", visits: 1.5 },
  { name: "Priya Jaiswal", phone: "+91 93054 12876", habit: "cash", visits: 1.5 },
  { name: "Gopal Prasad", phone: "+91 94531 68209", habit: "cash", visits: 1.5 },
  { name: "Meena Rawat", phone: "+91 97935 20481", habit: "cash", visits: 1 },
  { name: "Ashok Dixit", phone: "+91 98381 77534", habit: "cash", visits: 1 },
  { name: "Seema Bajpai", phone: "+91 88406 39152", habit: "cash", visits: 1 },
  { name: "Rahul Kashyap", phone: "+91 91405 56328", habit: "cash", visits: 1 },
  { name: "Nisha Maurya", phone: "+91 96707 84213", habit: "cash", visits: 1 },
  { name: "Vinod Sahu", phone: "+91 99369 02574", habit: "cash", visits: 1 },
  { name: "Sarita Devi", phone: "+91 82999 41630", habit: "credit_slow", visits: 1.5 },
  { name: "Ravi Shankar", phone: "+91 98382 50917", habit: "cash", visits: 1 },
  { name: "Asha Rani", phone: "+91 90059 36482", habit: "cash", visits: 1 },
  { name: "Mukesh Sonkar", phone: "+91 94153 70826", habit: "cash", visits: 1 },
  { name: "Rekha Tripathi", phone: "+91 97946 15093", habit: "cash", visits: 1 },
  { name: "Salim Ahmed", phone: "+91 93359 62740", habit: "cash", visits: 1 },
  { name: "Geeta Awasthi", phone: "+91 98074 28319", habit: "cash", visits: 0.8 },
  { name: "Pankaj Rastogi", phone: "+91 95061 83745", habit: "cash", visits: 0.8 },
  { name: "Kiran Bala", phone: "+91 91187 40652", habit: "cash", visits: 0.8 },
];

/** Demand multiplier by date: Diwali weeks (Diwali on Sun 8 Nov 2026) and the month-start salary bump. */
export function festiveFactor(day: string): number {
  if (day >= "2026-11-05" && day <= "2026-11-08") return 1.9; // Dhanteras to Diwali
  if (day >= "2026-10-28" && day <= "2026-11-10") return 1.45;
  if (day >= "2026-10-20" && day <= "2026-10-27") return 1.15; // Dussehra week and run-up
  return 1;
}
