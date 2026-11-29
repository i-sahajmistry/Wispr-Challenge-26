// Product art: a photo at /public/products/<slug>.jpg wins; this emoji is the fallback. Drop photos in, no code change.
export const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const E: Record<string, string> = {
  "Aata (loose)": "🌾", "Aashirvaad Aata 5kg": "🛍️", "Chawal (Sona Masoori, loose)": "🍚", "India Gate Basmati 1kg": "🍚", "Cheeni (loose)": "🧂",
  "Toor Dal (loose)": "🫘", "Moong Dal (loose)": "🫛", "Chana Dal (loose)": "🫘", "Besan (loose)": "🌽", "Poha (loose)": "🍘", "Suji (loose)": "🌾", "Maida (loose)": "🌾",
  "Fortune Mustard Oil 1L": "🛢️", "Fortune Refined Oil 1L": "🛢️", "Amul Ghee 1L": "🧈",
  "Amul Taaza Milk 500ml": "🥛", "Amul Gold Milk 500ml": "🥛", "Amul Dahi 400g": "🥣", "Amul Paneer 200g": "🧀", "Amul Butter 100g": "🧈", "Bread (Harvest Gold)": "🍞", Eggs: "🥚",
  "Maggi Masala Noodles 70g": "🍜", "Parle-G Biscuit": "🍪", "Britannia Good Day": "🍪", "Lay's Chips": "🥔", Kurkure: "🌽", "Haldiram Aloo Bhujia 200g": "🥨", "Haldiram Soan Papdi 250g": "🍬", "Cadbury Dairy Milk 50g": "🍫",
  "Tata Tea Premium 250g": "🍵", "Red Label Tea 250g": "🍵", "Bru Instant Coffee 50g": "☕", "Coca-Cola 750ml": "🥤", "Frooti 160ml": "🧃", "Bisleri Water 1L": "💧",
  "Tata Salt 1kg": "🧂", "Haldi Powder 100g": "🟡", "Lal Mirch Powder 100g": "🌶️", "Dhaniya Powder 100g": "🌿", "Jeera 100g": "🌱", "MDH Garam Masala 100g": "🫙",
  "Colgate Toothpaste 100g": "🪥", "Lifebuoy Soap 100g": "🧼", "Lux Soap 100g": "🧼", "Clinic Plus Shampoo Sachet": "🧴", "Parachute Coconut Oil 175ml": "🥥",
  "Surf Excel 1kg": "🧺", "Rin Bar": "🧼", "Vim Bar": "🧽", "Harpic 500ml": "🚽", "Good Knight Refill": "🦟", "Agarbatti (Cycle)": "🪔", "Diya (clay, dozen)": "🪔", "Matchbox (Ship)": "🔥",
  "Kaju 250g": "🥜", "Kishmish 250g": "🍇",
};
export const emoji = (n: string) => E[n] ?? "📦";
