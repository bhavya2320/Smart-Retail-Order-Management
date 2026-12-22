import crypto from 'crypto';
import type {
  AppEnvironment,
  CategoryNode,
  Customer,
  Delivery,
  Order,
  OrderItem,
  OrderStatus,
  PickPackTask,
  Product,
  RefundRecord,
  ReturnRecord,
  Shop,
  SkuVariant,
  StockReservation,
  SubcategoryNode,
} from '../shared/types.ts';
import { getDevSeedPassword, hashPassword } from './auth.ts';
import {
  appendAuditLog,
  appendNotification,
  createEmptyState,
  generateId,
  recordStockMovement,
  roundMoney,
  type DatabaseState,
  type StoredUser,
} from './db.ts';
import { verifyDatabaseIntegrity } from './verify.ts';
import { DEFAULT_GST_RATES } from '../shared/countries.ts';
import { calculateOrderTax, formatMoney } from '../shared/localization.ts';

function getCategoryHsnAndGst(categoryName: string): { hsnCode: string; gstRatePercent: number } {
  switch (categoryName) {
    case 'Electronics':
      return { hsnCode: '8504', gstRatePercent: 18 };
    case 'Fashion':
      return { hsnCode: '6109', gstRatePercent: 12 };
    case 'Grocery':
      return { hsnCode: '2106', gstRatePercent: 5 };
    case 'Home and Living':
      return { hsnCode: '6912', gstRatePercent: 12 };
    case 'Beauty and Personal Care':
      return { hsnCode: '3304', gstRatePercent: 18 };
    case 'Sports and Fitness':
      return { hsnCode: '9506', gstRatePercent: 12 };
    case 'Stationery and Office':
      return { hsnCode: '4820', gstRatePercent: 12 };
    default:
      return { hsnCode: '9997', gstRatePercent: 18 };
  }
}

function toInrPrice(usdApprox: number): number {
  const raw = usdApprox * 80;
  if (raw >= 5000) return Math.round(raw / 100) * 100 - 1;
  if (raw >= 1000) return Math.round(raw / 50) * 50 - 1;
  return Math.max(99, Math.round(raw / 10) * 10 - 1);
}

// Deterministic Mulberry32 PRNG so repeated seeds with the same seedNumber are reproducible
function createRng(seed: number) {
  let a = seed >>> 0;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickOne<T>(rng: () => number, items: T[]): T {
  return items[Math.floor(rng() * items.length)];
}

function intBetween(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const IMG_CARAFE = '/src/assets/images/product_ceramic_carafe_1797914122865.jpg';
const IMG_TOTE = '/src/assets/images/product_linen_tote_1797914123103.jpg';
const IMG_LAMP = '/src/assets/images/product_desk_lamp_1797914122747.jpg';
const IMG_FOLIO = '/src/assets/images/product_leather_folio_1797914122597.jpg';
const IMG_TUMBLER = '/src/assets/images/product_insulated_tumbler_1797914123032.jpg';

interface CategoryTaxonomyDef {
  name: string;
  code: string;
  description: string;
  attributeLabels: string[];
  brands: string[];
  subcategories: Array<{
    name: string;
    code: string;
    productRoots: string[];
    basePrice: [number, number];
    unit: string;
    sizes: string[];
    colors: string[];
    extraAttrKey: string;
    extraAttrValues: string[];
  }>;
}

const CATEGORY_TAXONOMY: CategoryTaxonomyDef[] = [
  {
    name: 'Electronics',
    code: 'ELC',
    description: 'Precision consumer electronics, charging gear, audio, and workspace peripherals.',
    attributeLabels: ['Interface', 'Finish', 'Warranty'],
    brands: ['Norden Tech', 'Voltline', 'Auralis', 'Indus Labs'],
    subcategories: [
      {
        name: 'Mobile Accessories',
        code: 'MOB',
        productRoots: ['GaN Fast Charger', 'Braided USB-C Cable', 'MagSafe Card Sleeve', 'Slim Silicone Phone Case', 'Tempered Glass Protector', 'Qi2 Wireless Pad', 'Magnetic Car Mount'],
        basePrice: [19, 68],
        unit: 'pcs',
        sizes: ['1 m', '2 m', '20 W', '65 W', 'Standard'],
        colors: ['Graphite', 'Slate Blue', 'Chalk', 'Obsidian', 'Mist'],
        extraAttrKey: 'Interface',
        extraAttrValues: ['USB-C PD', 'MagSafe', 'Qi2 15W', 'Lightning'],
      },
      {
        name: 'Computer Accessories',
        code: 'CMP',
        productRoots: ['Low-Profile Mechanical Keyboard', 'Ergonomic Wireless Mouse', 'USB-C 8-in-1 Hub', 'Machined Laptop Stand', '4K Autofocus Webcam', 'Aluminum Monitor Arm', 'Dual-Drive Dock'],
        basePrice: [34, 185],
        unit: 'pcs',
        sizes: ['Compact', 'Full Size', '10 Gbps', '14-16 in', 'Standard'],
        colors: ['Space Gray', 'Silver', 'Charcoal', 'Matte Black', 'Frost'],
        extraAttrKey: 'Interface',
        extraAttrValues: ['USB-C 3.2', 'Bluetooth 5.3', 'Thunderbolt 4', '2.4 GHz'],
      },
      {
        name: 'Audio Devices',
        code: 'AUD',
        productRoots: ['ANC Over-Ear Headphones', 'Compact Studio Speaker', 'True Wireless Earbuds', 'USB Condenser Microphone', 'Open-Back Monitor Cans', 'Pocket DAC Amplifier', 'Acoustic Soundbar'],
        basePrice: [49, 260],
        unit: 'pcs',
        sizes: ['Standard', 'Compact', 'Mini', 'Pro', 'Studio'],
        colors: ['Matte Black', 'Warm Silver', 'Deep Navy', 'Sandstone', 'Slate'],
        extraAttrKey: 'Connectivity',
        extraAttrValues: ['Bluetooth 5.3', 'USB-C Audio', '3.5mm Aux', 'Lossless'],
      },
      {
        name: 'Power & Charging',
        code: 'PWR',
        productRoots: ['Slim Power Bank 10K', 'Laptop Power Bank 25K', 'Desktop GaN Station', 'Surge Power Strip', 'Travel Adapter Kit', 'Foldable Solar Charger', 'Smart Battery Dock'],
        basePrice: [28, 129],
        unit: 'pcs',
        sizes: ['10000 mAh', '20000 mAh', '25000 mAh', '65 W', '140 W'],
        colors: ['Obsidian', 'Ash', 'Midnight', 'Titanium', 'Slate'],
        extraAttrKey: 'Output',
        extraAttrValues: ['30W PD', '65W PD', '100W PPS', '140W GaN'],
      },
      {
        name: 'Smart Home',
        code: 'SMH',
        productRoots: ['Matter Smart Plug', 'Air Quality Monitor', 'Wi-Fi Motion Sensor', 'Smart Thermostat Dial', 'Indoor Security Camera', 'Tunable LED Bulb Pack', 'Video Doorbell Unit'],
        basePrice: [22, 175],
        unit: 'pcs',
        sizes: ['Single', '2-Pack', '4-Pack', 'Standard', 'Compact'],
        colors: ['Matte White', 'Charcoal', 'Nickel', 'Stone', 'Black'],
        extraAttrKey: 'Protocol',
        extraAttrValues: ['Matter / Thread', 'Wi-Fi 6', 'Zigbee 3.0', 'Bluetooth'],
      },
      {
        name: 'Storage Devices',
        code: 'STR',
        productRoots: ['Portable NVMe SSD', 'Encrypted Flash Drive', 'SDXC UHS-II Card', 'Desktop Backup Drive', 'Dual-Bay RAID Enclosure', 'CFexpress Type-B Card', 'MicroSD Endurance Card'],
        basePrice: [24, 210],
        unit: 'pcs',
        sizes: ['128 GB', '256 GB', '512 GB', '1 TB', '2 TB'],
        colors: ['Gunmetal', 'Anodized Blue', 'Black', 'Silver', 'Bronze'],
        extraAttrKey: 'Speed',
        extraAttrValues: ['1050 MB/s', '2000 MB/s', '300 MB/s', 'USB4 40Gbps'],
      },
    ],
  },
  {
    name: 'Fashion',
    code: 'FSH',
    description: 'Minimalist everyday apparel, carry essentials, and refined footwear.',
    attributeLabels: ['Size', 'Color', 'Fabric'],
    brands: ['Malabar Loom', 'Deccan Craft', 'Indus Apparel', 'Jaipur Weave'],
    subcategories: [
      {
        name: "Men's Clothing",
        code: 'MEN',
        productRoots: ['Heavyweight Supima Tee', 'Brushed Oxford Shirt', 'Selvedge Tapered Jean', 'Pleated Chino Trouser', 'Waxed Utility Jacket', 'Linen Drawstring Short', 'Merino Crewneck Sweater'],
        basePrice: [38, 165],
        unit: 'pcs',
        sizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL'],
        colors: ['Charcoal', 'Navy', 'Olive', 'Bone', 'Slate'],
        extraAttrKey: 'Fabric',
        extraAttrValues: ['100% Organic Cotton', 'Belgian Linen', 'Fine Merino', 'Japanese Twill'],
      },
      {
        name: "Women's Clothing",
        code: 'WMN',
        productRoots: ['Poplin Midi Dress', 'Ribbed Knit Tank Top', 'Tailored Linen Kurti', 'High-Rise Straight Jean', 'Bias-Cut Silk Skirt', 'Handloom Cotton Saree', 'Cropped Wool Jacket'],
        basePrice: [44, 185],
        unit: 'pcs',
        sizes: ['XS', 'S', 'M', 'L', 'XL'],
        colors: ['Ecru', 'Midnight', 'Sage', 'Graphite', 'Indigo'],
        extraAttrKey: 'Fabric',
        extraAttrValues: ['Silk Blend', 'Washed Linen', 'Organic Poplin', 'Merino Knit'],
      },
      {
        name: 'Footwear',
        code: 'FTW',
        productRoots: ['Court Leather Sneaker', 'Suede Chelsea Boot', 'Canvas Slip-On Deck Shoe', 'Cushioned Recovery Slide', 'Minimalist Loafer', 'Weatherproof Trail Runner', 'Knit Daily Trainer'],
        basePrice: [48, 195],
        unit: 'pair',
        sizes: ['US 7', 'US 8', 'US 9', 'US 10', 'US 11', 'US 12'],
        colors: ['Chalk', 'Espresso', 'Obsidian', 'Taupe', 'Navy'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Full-Grain Leather', 'Waterproof Suede', 'Recycled Canvas', 'EVA Foam'],
      },
      {
        name: 'Bags & Luggage',
        code: 'BAG',
        productRoots: ['Heavyweight Linen Utility Tote', 'Waxed Canvas Weekend Duffle', 'Commuter Rolltop Pack', 'Slim Tech Briefcase', 'Ripstop Packing Cube Trio', 'Leather Crossbody Sling', 'Hard-Shell Carry-On'],
        basePrice: [52, 240],
        unit: 'pcs',
        sizes: ['Small', 'Medium', 'Large', '24 L', '40 L'],
        colors: ['Slate', 'Field Olive', 'Charcoal', 'Natural', 'Black'],
        extraAttrKey: 'Material',
        extraAttrValues: ['18oz Canvas', 'Waxed Twill', 'Recycled Nylon', 'Polycarbonate'],
      },
      {
        name: 'Outerwear',
        code: 'OUT',
        productRoots: ['Packable Rain Shell', 'Quilted Liner Vest', 'Double-Faced Wool Coat', 'Technical Windbreaker', 'Chore Canvas Overshirt', 'Insulated Parka', 'Storm Trench Coat'],
        basePrice: [85, 290],
        unit: 'pcs',
        sizes: ['S', 'M', 'L', 'XL', 'XXL'],
        colors: ['Stone', 'Dark Olive', 'Charcoal', 'Indigo', 'Black'],
        extraAttrKey: 'Weather Rating',
        extraAttrValues: ['Waterproof 3L', 'DWR Coated', 'Wind Resistant', 'Thermal Fill'],
      },
      {
        name: 'Accessories',
        code: 'ACC',
        productRoots: ['Full-Grain Leather Belt', 'Cashmere Ribbed Beanie', 'Polarized Acetate Sunglasses', 'Merino Knit Scarf', 'Cardholder Wallet', 'Woven Watch Strap', 'Structured Twill Cap'],
        basePrice: [28, 120],
        unit: 'pcs',
        sizes: ['One Size', '30 in', '32 in', '34 in', '36 in'],
        colors: ['Black', 'Chestnut', 'Slate', 'Sand', 'Navy'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Bridle Leather', 'Grade-A Cashmere', 'Bio-Acetate', 'Brushed Cotton'],
      },
    ],
  },
  {
    name: 'Grocery',
    code: 'GRC',
    description: 'Pantry staples, specialty dry goods, beverages, and daily household essentials.',
    attributeLabels: ['Weight', 'Unit', 'Packaging'],
    brands: ['Field & Grain', 'Alder Pantry', 'ClearSpring', 'Solstice Roasters'],
    subcategories: [
      {
        name: 'Packaged Food',
        code: 'PKG',
        productRoots: ['Artisan Sourdough Pasta', 'Heirloom Tomato Sauce', 'Organic Red Lentils', 'Japanese Sobanoodles', 'Extra-Virgin Olive Oil', 'Aged Balsamic Vinegar', 'Stone-Ground Cornmeal'],
        basePrice: [5, 24],
        unit: 'pack',
        sizes: ['250 g', '500 g', '750 ml', '1 kg'],
        colors: ['Original', 'Roasted Garlic', 'Herb', 'Organic'],
        extraAttrKey: 'Packaging',
        extraAttrValues: ['Glass Jar', 'Kraft Pouch', 'Recyclable Tin', 'Paper Box'],
      },
      {
        name: 'Snacks & Biscuits',
        code: 'SNK',
        productRoots: ['Sea Salt Kettle Chips', 'Oat & Cardamom Biscuits', 'Dark Chocolate Bark', 'Roasted Chickpea Crunch', 'Rosemary Flatbread Crackers', 'Trail Energy Bites', 'Almond Shortbread'],
        basePrice: [4, 15],
        unit: 'pack',
        sizes: ['120 g', '200 g', '300 g', 'Family 500 g'],
        colors: ['Sea Salt', 'Dark Cocoa', 'Rosemary', 'Spiced'],
        extraAttrKey: 'Packaging',
        extraAttrValues: ['Resealable Pouch', 'Sleeve Box', 'Foil Pack', 'Tin'],
      },
      {
        name: 'Breakfast & Cereals',
        code: 'BRK',
        productRoots: ['Maple Pecan Granola', 'Steel-Cut Rolled Oats', 'Buckwheat Pancake Mix', 'Organic Chia Seeds', 'Crunchy Almond Butter', 'Wildflower Raw Honey', 'Quinoa Breakfast Flakes'],
        basePrice: [6, 19],
        unit: 'jar',
        sizes: ['350 g', '500 g', '750 g', '1 kg'],
        colors: ['Original', 'Cinnamon', 'Cacao', 'Unsweetened'],
        extraAttrKey: 'Packaging',
        extraAttrValues: ['Glass Jar', 'Stand-Up Pouch', 'Cardboard Tub'],
      },
      {
        name: 'Dry Fruits & Nuts',
        code: 'DRY',
        productRoots: ['California Raw Almonds', 'Turkish Dried Figs', 'Whole Cashew Kernels', 'Roasted Pistachios', 'Medjool Dates Box', 'Golden Raisins', 'Mixed Berry Medleys'],
        basePrice: [8, 28],
        unit: 'pack',
        sizes: ['200 g', '400 g', '500 g', '1 kg'],
        colors: ['Raw', 'Lightly Salted', 'Dry Roasted', 'Organic'],
        extraAttrKey: 'Packaging',
        extraAttrValues: ['Vacuum Pouch', 'Kraft Box', 'Glass Canister'],
      },
      {
        name: 'Spices & Seasonings',
        code: 'SPC',
        productRoots: ['Tellicherry Black Pepper', 'Smoked Spanish Paprika', 'Single-Origin Turmeric', 'Ceylon Cinnamon Sticks', 'Flaky Finishing Sea Salt', 'Toasted Garam Masala', 'Wild Oregano Leaf'],
        basePrice: [5, 16],
        unit: 'jar',
        sizes: ['50 g', '85 g', '150 g', '250 g'],
        colors: ['Whole', 'Ground', 'Coarse Flake', 'Refill'],
        extraAttrKey: 'Packaging',
        extraAttrValues: ['Amber Glass Jar', 'Refill Pouch', 'Spice Tin'],
      },
      {
        name: 'Beverages',
        code: 'BEV',
        productRoots: ['Single-Origin Coffee Beans', 'Ceremonial Matcha Tin', 'Cold Brew Concentrate', 'Botanical Sparkling Tonic', 'Earl Grey Loose Leaf', 'Chamomile Herbal Blend', 'Raw Coconut Water'],
        basePrice: [6, 29],
        unit: 'pack',
        sizes: ['250 g', '340 g', '500 ml', '1 L', '6-Pack'],
        colors: ['Light Roast', 'Medium Roast', 'Original', 'Yuzu'],
        extraAttrKey: 'Packaging',
        extraAttrValues: ['Valve Bag', 'Aluminum Can', 'Glass Bottle', 'Metal Tin'],
      },
    ],
  },
  {
    name: 'Home and Living',
    code: 'HOM',
    description: 'Functional tableware, sculptural lighting, furniture, and quiet home objects.',
    attributeLabels: ['Material', 'Dimensions', 'Color'],
    brands: ['Deccan Studio', 'Indus Living', 'Norden Light', 'Konkan Craft'],
    subcategories: [
      {
        name: 'Kitchenware',
        code: 'KTC',
        productRoots: ['Stoneware Pour-Over Carafe', 'Double-Wall Travel Tumbler', 'Cast Iron Trivet Set', 'Cold-Pressed Linen Tea Towels', 'Hand-Blown Carafe Glasses', 'End-Grain Cutting Board', 'Carbon Steel Skillet'],
        basePrice: [28, 128],
        unit: 'pcs',
        sizes: ['Standard', 'Medium', 'Large', 'Set of 2', '600 ml'],
        colors: ['Charcoal', 'Warm Clay', 'Matte Indigo', 'Stone', 'Obsidian'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Stoneware', 'Borosilicate', 'Cast Iron', 'Belgian Flax'],
      },
      {
        name: 'Home Decor',
        code: 'DEC',
        productRoots: ['Cedar & Vetiver Soy Candle', 'Sculptural Ceramic Vase', 'Travertine Catchall Tray', 'Brass Incense Holder', 'Minimalist Wall Clock', 'Handwoven Jute Runner', 'Oak Picture Frame'],
        basePrice: [26, 98],
        unit: 'pcs',
        sizes: ['Small', 'Medium', 'Large', '8×10 in'],
        colors: ['Smoked Gray', 'Chalk', 'Natural', 'Raw Brass', 'Walnut'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Soy Wax', 'Travertine', 'Solid Oak', 'Matte Ceramic'],
      },
      {
        name: 'Furniture',
        code: 'FRN',
        productRoots: ['Walnut Entry Bench', 'Ash Wood Side Table', 'Counter Stool Pair', 'Slatted Media Console', 'Modular Bookshelf', 'Compact Writing Desk', 'Upholstered Lounge Chair'],
        basePrice: [140, 490],
        unit: 'pcs',
        sizes: ['100 cm', '120 cm', '150 cm', 'Compact', 'Standard'],
        colors: ['American Walnut', 'White Oak', 'Smoked Ash', 'Ebonized'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Solid Walnut', 'Kiln-Dried Oak', 'Powder Steel', 'Bouclé'],
      },
      {
        name: 'Lighting',
        code: 'LGT',
        productRoots: ['Anodized Architectural Desk Lamp', 'Fluted Glass Pendant Shade', 'Portable Rechargeable Table Lamp', 'Minimalist Floor Arc Lamp', 'Brushed Brass Sconce', 'Pleated Paper Lantern', 'Dimmable Reading Light'],
        basePrice: [64, 245],
        unit: 'pcs',
        sizes: ['Compact', '24 cm', 'Standard', 'Tall'],
        colors: ['Brushed Aluminum', 'Matte Black', 'Opal White', 'Sandstone'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Anodized Aluminum', 'Ribbed Glass', 'Spun Steel', 'Washi Paper'],
      },
      {
        name: 'Storage',
        code: 'HSG',
        productRoots: ['Lidded Felt Storage Bin', 'Bamboo Pantry Canisters', 'Wall-Mounted Coat Rail', 'Stackable Acrylic Organizer', 'Woven Seagrass Basket', 'Steel Magazine Rack', 'Drawer Divider Set'],
        basePrice: [22, 84],
        unit: 'set',
        sizes: ['Small', 'Medium', 'Large', '3-Piece'],
        colors: ['Warm Gray', 'Natural', 'Matte White', 'Charcoal'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Pressed Felt', 'Bamboo', 'Powder Steel', 'Seagrass'],
      },
      {
        name: 'Bedding',
        code: 'BED',
        productRoots: ['Merino Knit Desk Throw', 'Stonewashed Linen Duvet', 'Percale Fitted Sheet', 'Organic Cotton Pillowcases', 'Waffle Weave Blanket', 'Down-Alternative Comforter', 'Weighted Cotton Quilt'],
        basePrice: [42, 220],
        unit: 'set',
        sizes: ['Twin', 'Full', 'Queen', 'King', 'Standard'],
        colors: ['Ash Gray', 'Oatmeal', 'Fog Blue', 'Optic White', 'Sage'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Flax Linen', '300TC Percale', 'Brushed Merino', 'Organic Cotton'],
      },
    ],
  },
  {
    name: 'Beauty and Personal Care',
    code: 'BTY',
    description: 'Clean botanical skincare, salon haircare, fragrances, and daily grooming formulas.',
    attributeLabels: ['Volume', 'Shade / Scent', 'Skin Type'],
    brands: ['Solis Skin', 'Botanica Lab', 'Noir Atelier', 'Calm & Root'],
    subcategories: [
      {
        name: 'Skincare',
        code: 'SKN',
        productRoots: ['Gentle Gel Cleanser', 'Vitamin C Brightening Serum', 'Ceramide Barrier Cream', 'Mineral SPF 50 Fluid', 'Hyaluronic Mist Toner', 'Overnight Repair Balm', 'AHA Exfoliating Drops'],
        basePrice: [18, 64],
        unit: 'bottle',
        sizes: ['30 ml', '50 ml', '100 ml', '200 ml'],
        colors: ['Unscented', 'Botanical', 'Niacinamide', 'Rosehip'],
        extraAttrKey: 'Volume',
        extraAttrValues: ['30 ml dropper', '50 ml pump', '100 ml tube', '200 ml bottle'],
      },
      {
        name: 'Haircare',
        code: 'HRC',
        productRoots: ['Sulfate-Free Daily Shampoo', 'Silk Repair Conditioner', 'Argan Scalp Oil', 'Volumizing Sea Salt Spray', 'Keratin Leave-In Mask', 'Charcoal Detox Scrub', 'Thermal Protection Mist'],
        basePrice: [16, 48],
        unit: 'bottle',
        sizes: ['150 ml', '250 ml', '300 ml', '500 ml'],
        colors: ['Cedar', 'Hinoki', 'Eucalyptus', 'Unscented'],
        extraAttrKey: 'Volume',
        extraAttrValues: ['150 ml', '250 ml', '300 ml', '500 ml refill'],
      },
      {
        name: 'Body Care',
        code: 'BDY',
        productRoots: ['Botanical Body Wash', 'Shea Velvet Body Lotion', 'Pumice Exfoliating Polish', 'Rich Repair Hand Cream', 'Dry Brushing Body Oil', 'Aluminum-Free Deodorant', 'Foot Recovery Salve'],
        basePrice: [14, 42],
        unit: 'bottle',
        sizes: ['75 ml', '200 ml', '300 ml', '500 ml'],
        colors: ['Vetiver', 'Bergamot', 'Fig Leaf', 'Oat Milk'],
        extraAttrKey: 'Volume',
        extraAttrValues: ['75 ml tube', '200 ml jar', '300 ml pump', '500 ml bottle'],
      },
      {
        name: 'Cosmetics',
        code: 'CSM',
        productRoots: ['Tinted Skin Serum', 'Sheer Matte Lip Balm', 'Clear Brow Sculpt Gel', 'Cream Cheek Tint', 'Lengthening Tubing Mascara', 'Velvet Setting Powder', 'Silk Concealer Pen'],
        basePrice: [16, 44],
        unit: 'pcs',
        sizes: ['4 g', '8 g', '15 ml', '30 ml'],
        colors: ['Neutral 01', 'Warm 02', 'Rosewood', 'Berry', 'Translucent'],
        extraAttrKey: 'Shade',
        extraAttrValues: ['Sheer Ivory', 'Sandstone', 'Rosewood', 'Warm Amber'],
      },
      {
        name: 'Fragrances',
        code: 'FRG',
        productRoots: ['Hinoki & Cedar Eau de Parfum', 'Neroli Linen Mist', 'Smoked Amber Roll-On', 'Cardamom Vetiver Solid Perfume', 'Bergamot Travel Spray', 'Discovery Sample Set', 'Oud & Iris Extrait'],
        basePrice: [28, 138],
        unit: 'bottle',
        sizes: ['10 ml', '30 ml', '50 ml', '100 ml'],
        colors: ['Woody', 'Citrus', 'Amber', 'Floral'],
        extraAttrKey: 'Volume',
        extraAttrValues: ['10 ml travel', '30 ml spray', '50 ml EDP', '100 ml EDP'],
      },
      {
        name: 'Grooming',
        code: 'GRM',
        productRoots: ['Safety Double-Edge Razor', 'Soothing Aftershave Lotion', 'Sandlewood Beard Oil', 'Boar Bristle Comb', 'Precision Nail Clipper Kit', 'Charcoal Cleansing Bar', 'Shaving Cream Tube'],
        basePrice: [15, 58],
        unit: 'pcs',
        sizes: ['50 ml', '100 ml', '150 g', 'Standard'],
        colors: ['Brushed Steel', 'Matte Black', 'Walnut', 'Chrome'],
        extraAttrKey: 'Finish',
        extraAttrValues: ['Brushed Steel', 'Satin Chrome', 'Anodized Black', 'Natural'],
      },
    ],
  },
  {
    name: 'Sports and Fitness',
    code: 'SPT',
    description: 'Home training equipment, technical sportswear, yoga gear, and recovery essentials.',
    attributeLabels: ['Weight / Size', 'Material', 'Color'],
    brands: ['Peakform', 'Stride Lab', 'Zenith Active', 'Indus Move'],
    subcategories: [
      {
        name: 'Fitness Equipment',
        code: 'FIT',
        productRoots: ['Cast Iron Kettlebell', 'Hex Rubber Dumbbell Pair', 'Adjustable Resistance Bands', 'Weighted Jump Rope', 'Compact Pull-Up Bar', 'Foam Plyo Box', 'Ab Roller Wheel'],
        basePrice: [18, 135],
        unit: 'pcs',
        sizes: ['4 kg', '8 kg', '12 kg', '16 kg', 'Light/Med/Heavy'],
        colors: ['Matte Black', 'Slate', 'Olive', 'Charcoal'],
        extraAttrKey: 'Resistance',
        extraAttrValues: ['Light', 'Medium', 'Heavy', 'Pro'],
      },
      {
        name: 'Sportswear',
        code: 'SWK',
        productRoots: ['Breathable Running Tee', 'Four-Way Stretch Shorts', 'Seamless Training Legging', 'Quarter-Zip Tech Pullover', 'Merino Running Socks', 'Lightweight Gym Hoodie', 'Sweat-Wicking Tank'],
        basePrice: [22, 92],
        unit: 'pcs',
        sizes: ['XS', 'S', 'M', 'L', 'XL'],
        colors: ['Obsidian', 'Graphite', 'Indigo', 'Steel Blue', 'Ash'],
        extraAttrKey: 'Fabric',
        extraAttrValues: ['Recycled Poly', 'Merino Blend', 'Nylon Spandex', 'Mesh Knit'],
      },
      {
        name: 'Yoga',
        code: 'YOG',
        productRoots: ['Natural Cork Yoga Mat', 'High-Density Foam Block', 'Cotton Yoga Strap', 'Meditation Floor Cushion', 'Grip Alignment Towel', 'Linen Eye Pillow', 'Bolster Support Roll'],
        basePrice: [16, 88],
        unit: 'pcs',
        sizes: ['4 mm', '6 mm', 'Standard', 'Large'],
        colors: ['Cork', 'Sage', 'Charcoal', 'Clay', 'Indigo'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Natural Cork', 'EVA Foam', 'Organic Cotton', 'Buckwheat Fill'],
      },
      {
        name: 'Outdoor Equipment',
        code: 'OUT',
        productRoots: ['Ultralight Daypack 18L', 'Carbon Trekking Poles', 'Rechargeable Headlamp', 'Insulated Hydration Flask', 'Compact Hammock', 'Merino Trail Gaiter', 'Titanium Camp Mug'],
        basePrice: [24, 142],
        unit: 'pcs',
        sizes: ['18 L', '24 oz', '32 oz', 'Pair', 'Standard'],
        colors: ['Field Green', 'Burnt Slate', 'Charcoal', 'Stone'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Ripstop Nylon', 'Carbon Fiber', 'Titanium', '18/8 Steel'],
      },
      {
        name: 'Training Equipment',
        code: 'TRN',
        productRoots: ['Agility Speed Ladder', 'Grip Strengthening Ring', 'Weighted Vest 10kg', 'Balance Stability Disc', 'Battle Training Rope', 'Wrist Wrap Pair', 'Interval Gym Timer'],
        basePrice: [15, 118],
        unit: 'pcs',
        sizes: ['Small', 'Medium', 'Large', '10 kg', 'Standard'],
        colors: ['Black', 'Steel Gray', 'Cobalt', 'Sand'],
        extraAttrKey: 'Intensity',
        extraAttrValues: ['Beginner', 'Intermediate', 'Athlete', 'Commercial'],
      },
      {
        name: 'Recovery Products',
        code: 'REC',
        productRoots: ['Textured Foam Roller', 'Percussion Massage Mini', 'Dual Lacrosse Trigger Ball', 'Hot-Cold Gel Pack', 'Compression Calf Sleeve', 'Magnesium Soak Salts', 'Stretching Loop Strap'],
        basePrice: [12, 129],
        unit: 'pcs',
        sizes: ['12 in', '18 in', 'S/M', 'L/XL', 'Standard'],
        colors: ['Obsidian', 'Slate', 'Mist Gray', 'Navy'],
        extraAttrKey: 'Firmness',
        extraAttrValues: ['Soft', 'Medium', 'Firm', 'Extra Firm'],
      },
    ],
  },
  {
    name: 'Stationery and Office',
    code: 'STN',
    description: 'Archival notebooks, machined writing tools, desk organization, and studio paper goods.',
    attributeLabels: ['Format', 'Ruling / Tip', 'Material'],
    brands: ['Indus Studio', 'Paper Loom', 'Folio Press', 'Vindhya Craft'],
    subcategories: [
      {
        name: 'Notebooks',
        code: 'NTB',
        productRoots: ['Pebble Leather Notebook Folio', 'Lay-Flat Dotted Journal', 'Hardcover Grid Sketchbook', 'Pocket Field Memo Pack', 'Spiral Meeting Pad', 'Weekly Desk Planner', 'Refill Insert Trio'],
        basePrice: [14, 96],
        unit: 'pcs',
        sizes: ['A6', 'A5', 'B5', 'A4', '3-Pack'],
        colors: ['Deep Navy', 'Espresso', 'Slate', 'Charcoal', 'Kraft'],
        extraAttrKey: 'Ruling',
        extraAttrValues: ['Dot Grid 5mm', 'Lined 7mm', 'Plain 120gsm', 'Square Grid'],
      },
      {
        name: 'Writing Instruments',
        code: 'WRT',
        productRoots: ['Machined Brass Rollerball Pen', 'Anodized Fountain Pen', 'Drafting Mechanical Pencil', 'Archival Pigment Fineliners', 'Gel Ink Refill Pack', 'Felt Brush Marker Set', 'Highlighters Pastel Pack'],
        basePrice: [10, 68],
        unit: 'pcs',
        sizes: ['0.38 mm', '0.5 mm', '0.7 mm', 'Fine', 'Set of 6'],
        colors: ['Raw Brass', 'Matte Black', 'Silver', 'Graphite', 'Navy'],
        extraAttrKey: 'Ink / Lead',
        extraAttrValues: ['Black Gel', 'Blue Pigment', 'HB Graphite', 'Waterproof'],
      },
      {
        name: 'Office Supplies',
        code: 'OFC',
        productRoots: ['Desktop Steel Stapler', 'Heavyweight Binder Clips', 'Forged Office Scissors', 'Refillable Tape Dispenser', 'Magnetic Paperclip Dish', 'Index Tab Divider Set', 'Precision Metal Ruler'],
        basePrice: [8, 42],
        unit: 'pcs',
        sizes: ['Standard', 'Compact', '30 cm', '24-Pack'],
        colors: ['Obsidian', 'Brushed Steel', 'Warm Gray', 'Matte White'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Powder Steel', 'Anodized Alloy', 'Forged Steel', 'ABS Matte'],
      },
      {
        name: 'Art Supplies',
        code: 'ART',
        productRoots: ['Artist Watercolor Pan Set', 'Cold-Press Watercolor Block', 'Sable Detail Brush Trio', 'Charcoal Drawing Sticks', 'Acrylic Matte Tube Set', 'Hardwood Tabletop Easel', 'Gouache Studio Palette'],
        basePrice: [16, 86],
        unit: 'set',
        sizes: ['12-Color', '24-Color', 'A4', 'A3', 'Standard'],
        colors: ['Primary', 'Earth Tones', 'Monochrome', 'Natural'],
        extraAttrKey: 'Grade',
        extraAttrValues: ['Studio Grade', 'Artist Archival', 'Student', 'Professional'],
      },
      {
        name: 'Files and Folders',
        code: 'FLF',
        productRoots: ['Expanding Accordion File', 'Felt Document Sleeve', 'Snap-Closure Project Folder', 'Ring Binder Archive Box', 'Hanging File Frame Set', 'Poly Zip Pouch Trio', 'Certificate Folio'],
        basePrice: [12, 48],
        unit: 'pcs',
        sizes: ['A4', 'Letter', 'Legal', '3-Pack'],
        colors: ['Slate', 'Charcoal', 'Natural Kraft', 'Navy'],
        extraAttrKey: 'Material',
        extraAttrValues: ['Archival Board', 'Pressed Felt', 'Recycled Poly', 'Buckram'],
      },
      {
        name: 'Desk Accessories',
        code: 'DSK',
        productRoots: ['Walnut Monitor Riser Shelf', 'Wool Felt Desk Mat', 'Modular Pen Tray', 'Cable Management Spine', 'Magnetic Memo Board', 'Steel Bookends Pair', 'Valet Catchall Tray'],
        basePrice: [22, 165],
        unit: 'pcs',
        sizes: ['42 in', 'Small', 'Medium', 'Large'],
        colors: ['Walnut', 'Charcoal Felt', 'Matte Black', 'White Oak'],
        extraAttrKey: 'Material',
        extraAttrValues: ['American Walnut', 'Merino Felt', 'Powder Steel', 'Cork'],
      },
    ],
  },
];

function getFlagshipImage(productName: string): string | undefined {
  if (productName === 'Stoneware Pour-Over Carafe') return IMG_CARAFE;
  if (productName === 'Heavyweight Linen Utility Tote') return IMG_TOTE;
  if (productName === 'Anodized Architectural Desk Lamp') return IMG_LAMP;
  if (productName === 'Pebble Leather Notebook Folio') return IMG_FOLIO;
  if (productName === 'Double-Wall Travel Tumbler') return IMG_TUMBLER;
  return undefined;
}

function isoDaysAgo(days: number, hoursOffset = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(9 + hoursOffset, 20, 0, 0);
  if (d.getTime() > Date.now()) {
    return new Date(Date.now() - 10 * 60 * 1000).toISOString();
  }
  return d.toISOString();
}

export function buildDynamicSeedState(options?: {
  seedNumber?: number;
  environment?: AppEnvironment;
}): DatabaseState {
  const environment: AppEnvironment = options?.environment || (process.env.NODE_ENV === 'test' ? 'testing' : 'development');
  if (environment === 'production') {
    throw new Error('Refusing to generate fictional seed data in production environment.');
  }

  const seedNumber = options?.seedNumber ?? (Number(process.env.SEED_NUMBER) || 21998);
  const seedBatchId = `seed_smart_retail_in_v4_${seedNumber}`;
  const rng = createRng(seedNumber);
  const state = createEmptyState();
  const seedPass = getDevSeedPassword();
  const passwordHash = hashPassword(seedPass);

  // ---------------------------------------------------------------------------
  // 1. FIVE RICH INTERCONNECTED INDIAN DEMO STORES
  // ---------------------------------------------------------------------------
  interface StoreSpec {
    id: string;
    name: string;
    code: string;
    shortPrefix: string;
    domain: string;
    scenario: string;
    description: string;
    address: string;
    city: string;
    district: string;
    state: string;
    postalCode: string;
    phone: string;
    phoneNationalNumber: string;
    email: string;
    gstin: string;
    invoicePrefix: string;
    tax: number;
    staff: Array<{
      name: string;
      localEmail: string;
      role: StoredUser['role'];
      phoneNationalNumber: string;
    }>;
    lowStockTarget: number;
    outOfStockTarget: number;
    inactiveVariantTarget: number;
    extraStockAdjustments: number;
    orderSchedule: OrderStatus[];
    failedDeliveryIndices: number[];
    returnStatuses: ReturnRecord['status'][];
    damagedReturnIndices: number[];
    templateCount: number;
    highValueMultiplier?: number;
    discountFrequency?: 'normal' | 'high';
  }

  const storeSpecs: StoreSpec[] = [
    {
      id: 'shop_urban_essentials',
      name: 'Urban Essentials',
      code: 'UE-01',
      shortPrefix: 'UE',
      domain: 'urbanessentials.demo',
      scenario: 'Balanced Retail',
      description: 'Fully operational Mumbai flagship store with balanced catalog, daily orders, active reservations, deliveries, and returns.',
      address: '14 Kala Ghoda Road, Fort',
      city: 'Mumbai',
      district: 'Mumbai City',
      state: 'Maharashtra',
      postalCode: '400001',
      phone: '+91 9820112345',
      phoneNationalNumber: '9820112345',
      email: 'ops@urbanessentials.demo',
      gstin: '27AABCU1234F1Z5',
      invoicePrefix: 'UE/24-25/',
      tax: 18,
      staff: [
        { name: 'Ananya Deshmukh', localEmail: 'owner', role: 'owner', phoneNationalNumber: '9820110001' },
        { name: 'Kavya Nair', localEmail: 'sales', role: 'sales', phoneNationalNumber: '9820110002' },
        { name: 'Vikram Mehta', localEmail: 'vikram', role: 'sales', phoneNationalNumber: '9820110003' },
        { name: 'Meera Iyer', localEmail: 'dispatch', role: 'dispatch', phoneNationalNumber: '9820110004' },
      ],
      lowStockTarget: 14,
      outOfStockTarget: 5,
      inactiveVariantTarget: 4,
      extraStockAdjustments: 6,
      orderSchedule: [
        'delivered', 'delivered', 'delivered', 'delivered', 'delivered',
        'returned', 'returned', 'dispatched', 'out_for_delivery', 'packed',
        'packed', 'picking', 'picking', 'confirmed', 'confirmed',
        'pending_confirmation', 'draft', 'cancelled',
      ],
      failedDeliveryIndices: [],
      returnStatuses: ['refunded', 'refunded', 'received', 'approved', 'requested'],
      damagedReturnIndices: [2],
      templateCount: 5,
    },
    {
      id: 'shop_fresh_basket',
      name: 'Fresh Basket',
      code: 'FB-02',
      shortPrefix: 'FB',
      domain: 'freshbasket.demo',
      scenario: 'Inventory & Low Stock',
      description: 'Bengaluru inventory-stress store with healthy, low, zero-stock, damaged write-offs, restocks, and active reservations.',
      address: '88 100 Feet Road, Indiranagar',
      city: 'Bengaluru',
      district: 'Bengaluru Urban',
      state: 'Karnataka',
      postalCode: '560038',
      phone: '+91 9845023456',
      phoneNationalNumber: '9845023456',
      email: 'ops@freshbasket.demo',
      gstin: '29AABCF2345G1Z2',
      invoicePrefix: 'FB/24-25/',
      tax: 12,
      staff: [
        { name: 'Siddharth Rao', localEmail: 'owner', role: 'owner', phoneNationalNumber: '9845010001' },
        { name: 'Divya Krishnan', localEmail: 'sales', role: 'sales', phoneNationalNumber: '9845010002' },
        { name: 'Karan Hegde', localEmail: 'dispatch', role: 'dispatch', phoneNationalNumber: '9845010003' },
      ],
      lowStockTarget: 42,
      outOfStockTarget: 18,
      inactiveVariantTarget: 8,
      extraStockAdjustments: 22,
      orderSchedule: [
        'delivered', 'delivered', 'delivered', 'returned', 'dispatched',
        'packed', 'packed', 'picking', 'picking', 'confirmed',
        'confirmed', 'confirmed', 'confirmed', 'pending_confirmation', 'draft', 'cancelled',
      ],
      failedDeliveryIndices: [],
      returnStatuses: ['refunded', 'received', 'requested'],
      damagedReturnIndices: [1],
      templateCount: 5,
    },
    {
      id: 'shop_tech_square',
      name: 'Tech Square',
      code: 'TS-03',
      shortPrefix: 'TS',
      domain: 'techsquare.demo',
      scenario: 'Complex Fulfillment',
      description: 'Hyderabad fulfillment hub packed with multi-item orders, partial picks, staged packages, live dispatches, and failed delivery re-attempts.',
      address: 'Plot 14, Madhapur Main Road',
      city: 'Hyderabad',
      district: 'Hyderabad',
      state: 'Telangana',
      postalCode: '500081',
      phone: '+91 9849034567',
      phoneNationalNumber: '9849034567',
      email: 'ops@techsquare.demo',
      gstin: '36AABCT3456H1Z8',
      invoicePrefix: 'TS/24-25/',
      tax: 18,
      staff: [
        { name: 'Karthik Reddy', localEmail: 'owner', role: 'owner', phoneNationalNumber: '9849010001' },
        { name: 'Sneha Kulkarni', localEmail: 'sales', role: 'sales', phoneNationalNumber: '9849010002' },
        { name: 'Nikhil Varma', localEmail: 'dispatch', role: 'dispatch', phoneNationalNumber: '9849010003' },
        { name: 'Farhan Ali', localEmail: 'farhan', role: 'dispatch', phoneNationalNumber: '9849010004' },
      ],
      lowStockTarget: 16,
      outOfStockTarget: 6,
      inactiveVariantTarget: 6,
      extraStockAdjustments: 8,
      orderSchedule: [
        'delivered', 'delivered', 'delivered', 'delivered', 'returned',
        'dispatched', 'dispatched', 'dispatched', 'dispatched', 'out_for_delivery',
        'out_for_delivery', 'out_for_delivery', 'packed', 'packed', 'packed',
        'picking', 'picking', 'picking', 'picking', 'confirmed',
        'confirmed', 'pending_confirmation',
      ],
      failedDeliveryIndices: [5, 7],
      returnStatuses: ['refunded', 'approved', 'requested'],
      damagedReturnIndices: [0],
      templateCount: 5,
      highValueMultiplier: 1.35,
    },
    {
      id: 'shop_style_avenue',
      name: 'Style Avenue',
      code: 'SA-04',
      shortPrefix: 'SA',
      domain: 'styleavenue.demo',
      scenario: 'Returns & Refunds',
      description: 'Jaipur apparel & lifestyle store focused on cancellations, return approvals/rejections, damaged quarantine, restocking, and refunds.',
      address: 'C-19 Prithviraj Road, C-Scheme',
      city: 'Jaipur',
      district: 'Jaipur',
      state: 'Rajasthan',
      postalCode: '302001',
      phone: '+91 9829045678',
      phoneNationalNumber: '9829045678',
      email: 'ops@styleavenue.demo',
      gstin: '08AABCS4567J1Z1',
      invoicePrefix: 'SA/24-25/',
      tax: 12,
      staff: [
        { name: 'Priya Rathore', localEmail: 'owner', role: 'owner', phoneNationalNumber: '9829010001' },
        { name: 'Aarav Bhatia', localEmail: 'sales', role: 'sales', phoneNationalNumber: '9829010002' },
        { name: 'Pooja Verma', localEmail: 'dispatch', role: 'dispatch', phoneNationalNumber: '9829010003' },
      ],
      lowStockTarget: 12,
      outOfStockTarget: 4,
      inactiveVariantTarget: 6,
      extraStockAdjustments: 10,
      orderSchedule: [
        'delivered', 'delivered', 'delivered', 'delivered', 'returned',
        'returned', 'returned', 'returned', 'returned', 'returned',
        'returned', 'cancelled', 'cancelled', 'cancelled', 'cancelled',
        'dispatched', 'packed', 'picking', 'confirmed', 'draft',
      ],
      failedDeliveryIndices: [15],
      returnStatuses: [
        'refunded', 'refunded', 'refunded', 'refunded', 'received',
        'received', 'approved', 'approved', 'rejected', 'requested', 'requested',
      ],
      damagedReturnIndices: [1, 4, 5],
      templateCount: 5,
    },
    {
      id: 'shop_home_harmony',
      name: 'Home Harmony',
      code: 'HH-05',
      shortPrefix: 'HH',
      domain: 'homeharmony.demo',
      scenario: 'Multi-User & Enterprise Ops',
      description: 'New Delhi high-volume store with 8 staff accounts across all roles, heavy discounts, high-value corporate orders, and repeat templates.',
      address: 'B-12 Connaught Place',
      city: 'New Delhi',
      district: 'New Delhi',
      state: 'Delhi',
      postalCode: '110001',
      phone: '+91 9810056789',
      phoneNationalNumber: '9810056789',
      email: 'ops@homeharmony.demo',
      gstin: '07AABCH5678K1Z4',
      invoicePrefix: 'HH/24-25/',
      tax: 18,
      staff: [
        { name: 'Rohan Malhotra', localEmail: 'owner', role: 'owner', phoneNationalNumber: '9810010001' },
        { name: 'Shreya Kapoor', localEmail: 'shreya', role: 'owner', phoneNationalNumber: '9810010002' },
        { name: 'Neha Sharma', localEmail: 'sales', role: 'sales', phoneNationalNumber: '9810010003' },
        { name: 'Arjun Sethi', localEmail: 'arjun', role: 'sales', phoneNationalNumber: '9810010004' },
        { name: 'Riya Bansal', localEmail: 'riya', role: 'sales', phoneNationalNumber: '9810010005' },
        { name: 'Amit Joshi', localEmail: 'dispatch', role: 'dispatch', phoneNationalNumber: '9810010006' },
        { name: 'Tanvi Khanna', localEmail: 'tanvi', role: 'dispatch', phoneNationalNumber: '9810010007' },
        { name: 'Harsh Chauhan', localEmail: 'harsh', role: 'dispatch', phoneNationalNumber: '9810010008' },
      ],
      lowStockTarget: 18,
      outOfStockTarget: 6,
      inactiveVariantTarget: 6,
      extraStockAdjustments: 14,
      orderSchedule: [
        'delivered', 'delivered', 'delivered', 'delivered', 'delivered',
        'delivered', 'delivered', 'returned', 'returned', 'returned',
        'dispatched', 'dispatched', 'out_for_delivery', 'out_for_delivery', 'packed',
        'packed', 'picking', 'picking', 'confirmed', 'confirmed',
        'confirmed', 'pending_confirmation', 'draft', 'cancelled',
      ],
      failedDeliveryIndices: [10],
      returnStatuses: ['refunded', 'refunded', 'received', 'approved', 'rejected', 'requested'],
      damagedReturnIndices: [2],
      templateCount: 8,
      highValueMultiplier: 1.5,
      discountFrequency: 'high',
    },
  ];

  // Base pool of 15 realistic Indian customer profiles (shifted & localized per store)
  interface SeedCustomerSpec {
    name: string;
    nationalPrefix: string;
    emailSlug: string;
    line1: string;
    area: string;
    city: string;
    district: string;
    state: string;
    pin: string;
    landmark: string;
    altLine1?: string;
    altArea?: string;
    gstin?: string;
  }
  const customerPool: SeedCustomerSpec[] = [
    { name: 'Aarav Kulkarni', nationalPrefix: '9820411', emailSlug: 'aarav.kulkarni', line1: '402 Sea Breeze Towers, Hill Road', area: 'Bandra West', city: 'Mumbai', district: 'Mumbai Suburban', state: 'Maharashtra', pin: '400050', landmark: 'Near Mehboob Studio', altLine1: '18 Nariman Point Plaza', altArea: 'Nariman Point', gstin: '27AAACK1120D1Z5' },
    { name: 'Diya Banerjee', nationalPrefix: '9830122', emailSlug: 'diya.banerjee', line1: '24B Park Street, Fl 3', area: 'Park Street', city: 'Kolkata', district: 'Kolkata', state: 'West Bengal', pin: '700016', landmark: 'Opposite Flurys', altLine1: 'Sector V IT Park, Block B', altArea: 'Salt Lake' },
    { name: 'Karthik Nair', nationalPrefix: '9849033', emailSlug: 'karthik.nair', line1: '8-2-293/82 Road No 36', area: 'Jubilee Hills', city: 'Hyderabad', district: 'Hyderabad', state: 'Telangana', pin: '500033', landmark: 'Near Peddamma Temple', altLine1: 'Plot 14, Madhapur Main Rd', altArea: 'HITEC City' },
    { name: 'Meenakshi Iyer', nationalPrefix: '9840144', emailSlug: 'meenakshi.iyer', line1: '17 Luz Church Road', area: 'Mylapore', city: 'Chennai', district: 'Chennai', state: 'Tamil Nadu', pin: '600004', landmark: 'Behind Kapaleeshwarar Tank' },
    { name: 'Pranav Joshi', nationalPrefix: '9823055', emailSlug: 'pranav.joshi', line1: '1124 Fergusson College Road', area: 'Shivajinagar', city: 'Pune', district: 'Pune', state: 'Maharashtra', pin: '411016', landmark: 'Near Goodluck Chowk', altLine1: 'Unit 5, Koregaon Park Annexe', altArea: 'Koregaon Park' },
    { name: 'Sneha Patel', nationalPrefix: '9825066', emailSlug: 'sneha.patel', line1: '22 Sindhu Bhavan Marg', area: 'Bodakdev', city: 'Ahmedabad', district: 'Ahmedabad', state: 'Gujarat', pin: '380054', landmark: 'Near Rajpath Club' },
    { name: 'Raghavendra Rao', nationalPrefix: '9845077', emailSlug: 'raghav.rao', line1: '56 12th Main Road', area: 'Indiranagar', city: 'Bengaluru', district: 'Bengaluru Urban', state: 'Karnataka', pin: '560038', landmark: 'Near CMH Metro', altLine1: '19 Lavelle Road', altArea: 'Shanthala Nagar' },
    { name: 'Ishita Sharma', nationalPrefix: '9810088', emailSlug: 'ishita.sharma', line1: 'D-44 Defence Colony', area: 'Defence Colony', city: 'New Delhi', district: 'South East Delhi', state: 'Delhi', pin: '110024', landmark: 'Near Def Col Market' },
    { name: 'Varun Tiwari', nationalPrefix: '9811199', emailSlug: 'varun.tiwari', line1: 'Tower C, DLF Cyber City', area: 'Sector 24', city: 'Gurugram', district: 'Gurugram', state: 'Haryana', pin: '122002', landmark: 'Near Cyber Hub', altLine1: '45 Golf Course Road', altArea: 'DLF Phase 5' },
    { name: 'Anjali Menon', nationalPrefix: '9847010', emailSlug: 'anjali.menon', line1: '10/412 MG Road', area: 'Ernakulam', city: 'Kochi', district: 'Ernakulam', state: 'Kerala', pin: '682016', landmark: 'Near Maharajas Ground' },
    { name: 'Devendra Singh', nationalPrefix: '9829011', emailSlug: 'devendra.singh', line1: 'C-19 Prithviraj Road', area: 'C-Scheme', city: 'Jaipur', district: 'Jaipur', state: 'Rajasthan', pin: '302001', landmark: 'Near Central Park', altLine1: '8 MI Road', altArea: 'Ashok Nagar' },
    { name: 'Tanvi Deshpande', nationalPrefix: '9822012', emailSlug: 'tanvi.deshpande', line1: '77 Dharampeth Extension', area: 'Dharampeth', city: 'Nagpur', district: 'Nagpur', state: 'Maharashtra', pin: '440010', landmark: 'Near Traffic Park' },
    { name: 'Harshvardhan Gupta', nationalPrefix: '9839013', emailSlug: 'harsh.gupta', line1: '3/14 Hazratganj', area: 'Hazratganj', city: 'Lucknow', district: 'Lucknow', state: 'Uttar Pradesh', pin: '226001', landmark: 'Near GPO', altLine1: '12 Gomti Nagar', altArea: 'Vibhuti Khand' },
    { name: 'Simran Kaur', nationalPrefix: '9814014', emailSlug: 'simran.kaur', line1: 'House 214, Sector 9-C', area: 'Sector 9', city: 'Chandigarh', district: 'Chandigarh', state: 'Chandigarh', pin: '160009', landmark: 'Near Sukhna Lake Road' },
    { name: 'Nikhil Subramanian', nationalPrefix: '9843015', emailSlug: 'nikhil.subramanian', line1: '61 Race Course Road', area: 'Race Course', city: 'Coimbatore', district: 'Coimbatore', state: 'Tamil Nadu', pin: '641018', landmark: 'Near Thomas Park', altLine1: '9 Avinashi Road', altArea: 'Peelamedu' },
  ];

  const carriers = ['Delhivery', 'Blue Dart', 'DTDC', 'Ecom Express', 'Shadowfax'];
  const returnReasons = [
    'Preferred different finish upon unboxing',
    'Duplicate item ordered by mistake',
    'Transit scuffing on outer casing',
    'Sizing exchange requested',
    'Gift return within 30-day window',
    'Damaged seal reported on delivery',
    'Color slightly darker than expected',
    'Customer project cancelled',
    'Defective latch discovered on check',
    'Wrong variant packed initially',
    'Partial order satisfaction return',
  ];
  const templateNames = [
    'Studio Onboarding Kit',
    'Cafe Drinkware Restock',
    'Executive Desk Bundle',
    'Travel Essentials Pack',
    'Quarterly Pantry Box',
    'Botanical Welcome Set',
    'Corporate Festive Hamper',
    'Regional Store Starter Pack',
  ];

  let globalProductSeq = 0;

  for (let sIdx = 0; sIdx < storeSpecs.length; sIdx++) {
    const sp = storeSpecs[sIdx];
    const shop: Shop = {
      id: sp.id,
      name: sp.name,
      code: sp.code,
      description: sp.description,
      demoScenario: sp.scenario,
      address: sp.address,
      city: sp.city,
      district: sp.district,
      state: sp.state,
      postalCode: sp.postalCode,
      countryCode: 'IN',
      countryName: 'India',
      callingCode: '+91',
      phone: sp.phone,
      phoneCountryCode: 'IN',
      phoneNationalNumber: sp.phoneNationalNumber,
      email: sp.email,
      currency: 'INR',
      currencyManualOverride: false,
      locale: 'en-IN',
      timezone: 'Asia/Kolkata',
      dateFormat: 'DD/MM/YYYY',
      taxRatePercent: sp.tax,
      gstEnabled: true,
      gstRegistered: true,
      gstin: sp.gstin,
      gstRates: [...DEFAULT_GST_RATES],
      invoicePrefix: sp.invoicePrefix,
      nextInvoiceNumber: 1,
      maxSalesDiscountPercent: 10,
      maxOwnerDiscountPercent: 50,
      reservationExpiryHours: 24,
      lowStockDefaultThreshold: 8,
      isDemoSeed: true,
      environment,
      seedBatchId,
      createdAt: isoDaysAgo(120 - sIdx * 3),
      updatedAt: isoDaysAgo(1),
    };
    state.shops.push(shop);

    // Users for this store
    const storeUsers: StoredUser[] = sp.staff.map((u, idx) => ({
      id: `usr_${sp.shortPrefix.toLowerCase()}_${u.localEmail}`,
      shopId: shop.id,
      name: u.name,
      email: `${u.localEmail}@${sp.domain}`,
      phone: `+91 ${u.phoneNationalNumber}`,
      phoneCountryCode: 'IN',
      phoneCallingCode: '+91',
      phoneNationalNumber: u.phoneNationalNumber,
      role: u.role,
      isActive: true,
      isDemoSeed: true,
      environment,
      seedBatchId,
      passwordHash,
      lastLoginAt: isoDaysAgo(idx % 4, -idx),
      createdAt: isoDaysAgo(100 - idx * 4),
      updatedAt: isoDaysAgo(idx % 3),
    }));
    state.users.push(...storeUsers);

    const owner = storeUsers.find((u) => u.role === 'owner')!;
    const salesUsers = storeUsers.filter((u) => u.role === 'sales');
    const dispatchUsers = storeUsers.filter((u) => u.role === 'dispatch');

    // Categories (7) x Subcategories (5) x Products (5) = 175 products per store
    const shopVariants: SkuVariant[] = [];
    const productById = new Map<string, Product>();
    const usedSkus = new Set<string>();
    let lowStockCreated = 0;
    let outOfStockCreated = 0;
    let inactiveCreated = 0;

    for (const catDef of CATEGORY_TAXONOMY) {
      const catId = `cat_${sp.shortPrefix.toLowerCase()}_${slugify(catDef.name)}`;
      const subNodes: SubcategoryNode[] = [];
      const catNode: CategoryNode = {
        id: catId,
        shopId: shop.id,
        name: catDef.name,
        slug: slugify(catDef.name),
        description: catDef.description,
        attributeLabels: catDef.attributeLabels,
        subcategories: subNodes,
      };
      state.categories.push(catNode);

      const selectedSubs = catDef.subcategories.slice(0, 5);
      for (const subDef of selectedSubs) {
        const subId = `sub_${sp.shortPrefix.toLowerCase()}_${catDef.code.toLowerCase()}_${subDef.code.toLowerCase()}`;
        const subNode: SubcategoryNode = {
          id: subId,
          shopId: shop.id,
          categoryId: catId,
          name: subDef.name,
          slug: slugify(subDef.name),
          attributeLabels: [subDef.extraAttrKey, 'Size', 'Color'],
        };
        subNodes.push(subNode);
        state.subcategories.push(subNode);

        // 5 distinct products per subcategory (35 x 5 = 175 products/store)
        const prodCount = Math.min(5, subDef.productRoots.length);
        for (let pIdx = 0; pIdx < prodCount; pIdx++) {
          globalProductSeq += 1;
          const pName = subDef.productRoots[pIdx];
          const brand = pickOne(rng, catDef.brands);
          const imageUrl = getFlagshipImage(pName);
          const extraVal = subDef.extraAttrValues[(pIdx + sIdx) % subDef.extraAttrValues.length];
          const productId = `prd_${sp.shortPrefix.toLowerCase()}_${catDef.code.toLowerCase()}_${subDef.code.toLowerCase()}_${String(pIdx + 1).padStart(2, '0')}`;
          const { hsnCode, gstRatePercent } = getCategoryHsnAndGst(catDef.name);

          const product: Product = {
            id: productId,
            shopId: shop.id,
            name: pName,
            description: `${brand} ${pName.toLowerCase()} stocked by ${sp.name} (${subDef.extraAttrKey}: ${extraVal}).`,
            category: catDef.name,
            subcategory: subDef.name,
            categoryId: catId,
            subcategoryId: subId,
            brand,
            imageUrl,
            hsnCode,
            gstRatePercent,
            attributes: { [subDef.extraAttrKey]: extraVal },
            isActive: true,
            isDemoSeed: true,
            environment,
            seedBatchId,
            createdBy: owner.id,
            createdAt: isoDaysAgo(intBetween(rng, 45, 95)),
            updatedAt: isoDaysAgo(intBetween(rng, 1, 20)),
          };
          state.products.push(product);
          productById.set(product.id, product);

          const isMultiRich = Boolean(imageUrl) || (pIdx === 0 && sIdx === 2);
          const variantCount = isMultiRich ? 4 : 2;
          const rawSell = toInrPrice(intBetween(rng, subDef.basePrice[0], subDef.basePrice[1]));
          const baseSell = sp.highValueMultiplier ? roundMoney(rawSell * sp.highValueMultiplier) : rawSell;

          for (let vIdx = 0; vIdx < variantCount; vIdx++) {
            const size = subDef.sizes[(vIdx + sIdx) % subDef.sizes.length];
            const color = subDef.colors[(pIdx + vIdx + sIdx) % subDef.colors.length];
            let sku = `${sp.shortPrefix}-${catDef.code}-${subDef.code}-${String(pIdx + 1).padStart(2, '0')}-${String(vIdx + 1).padStart(2, '0')}`;
            if (usedSkus.has(sku)) sku = `${sku}-${globalProductSeq}`;
            usedSkus.add(sku);

            let stock = intBetween(rng, 22, 85);
            const reorder = intBetween(rng, 6, 12);
            let isActive = true;

            if (lowStockCreated < sp.lowStockTarget && pIdx === 1 && vIdx === 0) {
              stock = intBetween(rng, 2, Math.max(2, reorder - 1));
              lowStockCreated += 1;
            } else if (lowStockCreated < sp.lowStockTarget && sp.id === 'shop_fresh_basket' && pIdx === 3 && vIdx === 1) {
              stock = intBetween(rng, 1, Math.max(1, reorder - 2));
              lowStockCreated += 1;
            } else if (outOfStockCreated < sp.outOfStockTarget && pIdx === 2 && vIdx === 0) {
              stock = 0;
              outOfStockCreated += 1;
            } else if (inactiveCreated < sp.inactiveVariantTarget && pIdx === 4 && vIdx === variantCount - 1) {
              isActive = false;
              stock = intBetween(rng, 4, 15);
              inactiveCreated += 1;
            }

            const sellingPrice = roundMoney(baseSell + vIdx * (baseSell >= 5000 ? 500 : baseSell >= 1500 ? 200 : 100));
            const costPrice = roundMoney(sellingPrice * 0.56);

            const variant: SkuVariant = {
              id: `var_${sku.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
              shopId: shop.id,
              productId: product.id,
              sku,
              size,
              color,
              unit: subDef.unit,
              sellingPrice,
              costPrice,
              barcode: `890${String(100000000 + globalProductSeq * 100 + vIdx)}`,
              attributes: { [subDef.extraAttrKey]: extraVal, Size: size, Color: color },
              physicalStock: stock,
              reservedStock: 0,
              reorderLevel: reorder,
              isActive,
              isDemoSeed: true,
              environment,
              seedBatchId,
              createdAt: product.createdAt,
              updatedAt: product.updatedAt,
            };
            state.skuVariants.push(variant);
            shopVariants.push(variant);

            if (stock > 0) {
              recordStockMovement(state, {
                shopId: shop.id,
                productId: product.id,
                variant,
                productName: product.name,
                movementType: 'initial_stock',
                quantity: stock,
                previousStock: 0,
                newStock: stock,
                previousReserved: 0,
                newReserved: 0,
                reason: `Opening inventory count (${sp.name})`,
                actor: owner,
              });
            }
          }
        }
      }
    }

    // Extra stock adjustments (received / manual adjustment / damaged goods)
    const adjustableVariants = shopVariants.filter((v) => v.isActive && v.physicalStock >= 12);
    for (let a = 0; a < sp.extraStockAdjustments && a < adjustableVariants.length; a++) {
      const target = adjustableVariants[(a * 7 + sIdx) % adjustableVariants.length];
      const product = productById.get(target.productId)!;
      const prev = target.physicalStock;
      if (a % 3 === 0) {
        const delta = intBetween(rng, 4, 15);
        target.physicalStock += delta;
        recordStockMovement(state, {
          shopId: shop.id,
          productId: product.id,
          variant: target,
          productName: product.name,
          movementType: 'stock_received',
          quantity: delta,
          previousStock: prev,
          newStock: target.physicalStock,
          previousReserved: target.reservedStock,
          newReserved: target.reservedStock,
          reason: `Replenishment PO received at ${sp.city} warehouse`,
          actor: owner,
        });
      } else if (a % 3 === 1) {
        const loss = Math.min(2, prev - 5);
        if (loss > 0) {
          target.physicalStock -= loss;
          recordStockMovement(state, {
            shopId: shop.id,
            productId: product.id,
            variant: target,
            productName: product.name,
            movementType: 'damaged_goods',
            quantity: -loss,
            previousStock: prev,
            newStock: target.physicalStock,
            previousReserved: target.reservedStock,
            newReserved: target.reservedStock,
            reason: 'Damaged packaging written off during shelf audit',
            actor: dispatchUsers[0],
          });
        }
      } else {
        const adj = 2;
        target.physicalStock += adj;
        recordStockMovement(state, {
          shopId: shop.id,
          productId: product.id,
          variant: target,
          productName: product.name,
          movementType: 'manual_adjustment',
          quantity: adj,
          previousStock: prev,
          newStock: target.physicalStock,
          previousReserved: target.reservedStock,
          newReserved: target.reservedStock,
          reason: 'Cycle count reconciliation adjustment',
          actor: owner,
        });
      }
    }

    // 15 Customers per store
    const customers: Customer[] = customerPool.map((c, idx) => {
      const phoneNational = `${c.nationalPrefix}${String(sIdx)}${String(idx).padStart(2, '0')}`;
      const addresses = [
        {
          id: generateId('adr'),
          label: idx % 2 === 0 ? 'Office' : 'Home',
          line1: c.line1,
          area: c.area,
          city: c.city,
          district: c.district,
          state: c.state,
          postalCode: c.pin,
          landmark: c.landmark,
          country: 'India',
          countryCode: 'IN',
          isDefault: true,
        },
      ];
      if (c.altLine1 || (sp.id === 'shop_home_harmony' && idx < 10)) {
        addresses.push({
          id: generateId('adr'),
          label: idx % 2 === 0 ? 'Home' : 'Warehouse',
          line1: c.altLine1 || `Suite ${12 + idx}, Commercial Tower`,
          area: c.altArea || c.area,
          city: c.city,
          district: c.district,
          state: c.state,
          postalCode: c.pin,
          landmark: c.landmark,
          country: 'India',
          countryCode: 'IN',
          isDefault: false,
        });
      }
      return {
        id: `cus_${sp.shortPrefix.toLowerCase()}_${String(idx + 1).padStart(2, '0')}`,
        shopId: shop.id,
        name: c.name,
        countryCode: 'IN',
        phone: `+91 ${phoneNational}`,
        phoneCountryCode: 'IN',
        phoneCallingCode: '+91',
        phoneNationalNumber: phoneNational,
        email: `${c.emailSlug}@${sp.shortPrefix.toLowerCase()}-customers.example.in`,
        gstin: c.gstin,
        addresses,
        notes: idx % 4 === 0 ? 'Priority account - prefers morning courier delivery.' : idx % 3 === 0 ? 'Recurring corporate buyer.' : '',
        createdBy: salesUsers[idx % salesUsers.length].id,
        createdAt: isoDaysAgo(70 - idx * 3),
        updatedAt: isoDaysAgo(Math.max(1, 20 - idx)),
      };
    });
    state.customers.push(...customers);

    // Orders tailored to this store's operational scenario
    const sellableVariants = shopVariants.filter((v) => v.isActive && v.physicalStock >= 16);
    const createdOrders: Order[] = [];
    const itemsByOrder = new Map<string, OrderItem[]>();
    const activeReserveStatuses: OrderStatus[] = ['confirmed', 'picking', 'packed'];
    const fulfilledStatuses: OrderStatus[] = ['dispatched', 'out_for_delivery', 'delivered', 'returned'];

    for (let i = 0; i < sp.orderSchedule.length; i++) {
      const status = sp.orderSchedule[i];
      const daysAgo = Math.max(0, Math.round((sp.orderSchedule.length - 1 - i) * 1.6));
      const customer = customers[i % customers.length];
      const sales = salesUsers[i % salesUsers.length];
      const disp = dispatchUsers[i % dispatchUsers.length];
      const createdAt = isoDaysAgo(daysAgo, (i % 5) - 2);
      const orderId = generateId('ord');
      state.counters.order += 1;
      const orderNumber = `ORD-${state.counters.order}`;
      const lineCount = sp.id === 'shop_tech_square' ? intBetween(rng, 2, 4) : i % 3 === 0 ? 1 : intBetween(rng, 2, 3);

      const chosenVariants = new Set<string>();
      const items: OrderItem[] = [];
      for (let l = 0; l < lineCount; l++) {
        let candidate = sellableVariants[(i * 7 + l * 11 + sIdx * 3) % sellableVariants.length];
        let guard = 0;
        while (chosenVariants.has(candidate.id) && guard < 20) {
          candidate = pickOne(rng, sellableVariants);
          guard += 1;
        }
        chosenVariants.add(candidate.id);
        const product = productById.get(candidate.productId)!;
        const qty = sp.id === 'shop_home_harmony' && i % 4 === 0 ? intBetween(rng, 2, 4) : intBetween(rng, 1, 2);
        const pickedQty =
          ['packed', 'dispatched', 'out_for_delivery', 'delivered', 'returned'].includes(status)
            ? qty
            : status === 'picking'
              ? l === 0
                ? Math.max(1, qty - 1)
                : 0
              : 0;
        items.push({
          id: generateId('oit'),
          shopId: shop.id,
          orderId,
          productId: product.id,
          variantId: candidate.id,
          productName: product.name,
          sku: candidate.sku,
          variantLabel: `${candidate.size} · ${candidate.color}`,
          unitPrice: candidate.sellingPrice,
          quantity: qty,
          lineTotal: roundMoney(candidate.sellingPrice * qty),
          pickedQuantity: pickedQty,
          createdAt,
        });
      }

      const subtotal = roundMoney(items.reduce((s, it) => s + it.lineTotal, 0));
      const useHighDiscount = sp.discountFrequency === 'high';
      const discountType: Order['discountType'] =
        useHighDiscount
          ? i % 2 === 0 ? 'percentage' : 'fixed'
          : i % 4 === 0 ? 'percentage' : i % 7 === 0 ? 'fixed' : 'none';
      const discountValue =
        discountType === 'percentage' ? intBetween(rng, 5, 10) : discountType === 'fixed' ? 500 : 0;
      const discountAmount =
        discountType === 'percentage'
          ? roundMoney(subtotal * (discountValue / 100))
          : discountType === 'fixed'
            ? roundMoney(Math.min(subtotal, discountValue))
            : 0;
      const address = customer.addresses[i % customer.addresses.length];
      const taxable = Math.max(0, subtotal - discountAmount);
      const { taxRatePercent, taxAmount, taxBreakdown } = calculateOrderTax({
        taxableAmount: taxable,
        shop,
        deliveryCountryCode: address.countryCode || 'IN',
        deliveryState: address.state,
      });
      const totalAmount = roundMoney(taxable + taxAmount);
      const invoiceNum = `${shop.invoicePrefix || 'INV/24-25/'}${String(shop.nextInvoiceNumber || 1).padStart(4, '0')}`;
      shop.nextInvoiceNumber = (shop.nextInvoiceNumber || 1) + 1;

      const history: Order['statusHistory'] = [
        { status: 'draft', note: 'Order created', actorId: sales.id, actorName: sales.name, timestamp: createdAt },
      ];
      if (status === 'pending_confirmation') {
        history.push({ status: 'pending_confirmation', note: 'Awaiting stock confirmation', actorId: sales.id, actorName: sales.name, timestamp: createdAt });
      }
      if (status === 'cancelled') {
        history.push({ status: 'confirmed', note: 'Stock reserved temporarily', actorId: owner.id, actorName: owner.name, timestamp: createdAt });
        history.push({ status: 'cancelled', note: 'Cancelled by customer before dispatch - stock released', actorId: owner.id, actorName: owner.name, timestamp: createdAt });
      }

      const needsTask = activeReserveStatuses.includes(status) || fulfilledStatuses.includes(status);
      if (needsTask) {
        history.push({ status: 'confirmed', note: 'Stock reserved atomically', actorId: owner.id, actorName: owner.name, timestamp: createdAt });
      }
      if (['picking', 'packed', ...fulfilledStatuses].includes(status)) {
        history.push({ status: 'picking', note: 'Assigned to picking queue', actorId: disp.id, actorName: disp.name, timestamp: createdAt });
      }
      if (['packed', ...fulfilledStatuses].includes(status)) {
        history.push({ status: 'packed', note: 'Packing checklist verified', actorId: disp.id, actorName: disp.name, timestamp: createdAt });
      }
      const carrier = carriers[(i + sIdx) % carriers.length];
      const tracking = `TRK-${sp.shortPrefix}-${String(100000 + i * 73)}`;
      if (fulfilledStatuses.includes(status)) {
        history.push({ status: 'dispatched', note: `Handed to ${carrier} (${tracking})`, actorId: disp.id, actorName: disp.name, timestamp: createdAt });
      }
      if (['out_for_delivery', 'delivered', 'returned'].includes(status)) {
        history.push({ status: 'out_for_delivery', note: 'Out for local delivery', actorId: disp.id, actorName: disp.name, timestamp: createdAt });
      }
      if (['delivered', 'returned'].includes(status)) {
        history.push({ status: 'delivered', note: `Delivered to ${customer.name}`, actorId: disp.id, actorName: disp.name, timestamp: isoDaysAgo(Math.max(0, daysAgo - 1)) });
      }
      if (status === 'returned') {
        history.push({ status: 'returned', note: 'Return processed', actorId: owner.id, actorName: owner.name, timestamp: isoDaysAgo(Math.max(0, daysAgo - 1)) });
      }

      const order: Order = {
        id: orderId,
        shopId: shop.id,
        orderNumber,
        invoiceNumber: invoiceNum,
        currency: shop.currency,
        locale: shop.locale,
        customerId: customer.id,
        customerName: customer.name,
        customerPhone: customer.phone,
        deliveryAddress: address,
        status,
        subtotal,
        discountType,
        discountValue,
        discountAmount,
        taxRatePercent,
        taxAmount,
        taxBreakdown,
        totalAmount,
        notes: status === 'cancelled' ? 'Customer requested cancellation prior to dispatch.' : i % 5 === 0 ? 'Handle with care - fragile items.' : '',
        assignedSalesId: sales.id,
        assignedSalesName: sales.name,
        statusHistory: history,
        createdAt,
        updatedAt: createdAt,
      };
      state.orders.push(order);
      state.orderItems.push(...items);
      createdOrders.push(order);
      itemsByOrder.set(order.id, items);

      if (activeReserveStatuses.includes(status)) {
        for (const item of items) {
          const variant = shopVariants.find((v) => v.id === item.variantId)!;
          if (variant.physicalStock - variant.reservedStock < item.quantity) continue;
          const prevRes = variant.reservedStock;
          variant.reservedStock += item.quantity;
          const rsv: StockReservation = {
            id: generateId('rsv'),
            shopId: shop.id,
            orderId: order.id,
            orderNumber,
            productId: item.productId,
            variantId: variant.id,
            sku: variant.sku,
            quantity: item.quantity,
            status: 'active',
            expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
            createdAt,
            updatedAt: createdAt,
          };
          state.stockReservations.push(rsv);
          recordStockMovement(state, {
            shopId: shop.id,
            productId: item.productId,
            variant,
            productName: item.productName,
            movementType: 'stock_reservation',
            quantity: item.quantity,
            previousStock: variant.physicalStock,
            newStock: variant.physicalStock,
            previousReserved: prevRes,
            newReserved: variant.reservedStock,
            orderId: order.id,
            orderNumber,
            reason: `Reserved for ${orderNumber}`,
            actor: owner,
          });
        }
      }

      if (needsTask) {
        const taskStatus: PickPackTask['status'] =
          status === 'confirmed' ? 'pending_pick' : status === 'picking' ? 'picking' : 'packed';
        state.pickPackTasks.push({
          id: generateId('ppk'),
          shopId: shop.id,
          orderId: order.id,
          orderNumber,
          status: taskStatus,
          items: items.map((item) => ({
            orderItemId: item.id,
            variantId: item.variantId,
            sku: item.sku,
            productName: item.productName,
            variantLabel: item.variantLabel,
            requiredQty: item.quantity,
            pickedQty: item.pickedQuantity,
            checked: item.pickedQuantity >= item.quantity,
          })),
          packingChecklist: [
            { id: 'chk_qty', label: 'Verify SKU and quantity against slip', checked: taskStatus === 'packed' },
            { id: 'chk_wrap', label: 'Protective cushioning inserted', checked: taskStatus === 'packed' },
            { id: 'chk_seal', label: 'Tamper seal applied & label legible', checked: taskStatus === 'packed' },
          ],
          packingNotes: order.notes,
          packageCount: items.length > 2 ? 2 : 1,
          weightKg: Number((1.1 + items.length * 0.65).toFixed(1)),
          pickedBy: taskStatus !== 'pending_pick' ? disp.id : undefined,
          pickedByName: taskStatus !== 'pending_pick' ? disp.name : undefined,
          pickedAt: taskStatus === 'packed' ? createdAt : undefined,
          packedBy: taskStatus === 'packed' ? disp.id : undefined,
          packedByName: taskStatus === 'packed' ? disp.name : undefined,
          packedAt: taskStatus === 'packed' ? createdAt : undefined,
          createdAt,
          updatedAt: createdAt,
        });
      }

      if (status === 'packed' || fulfilledStatuses.includes(status)) {
        const isFailedDelivery = sp.failedDeliveryIndices.includes(i);
        const dStatus: Delivery['status'] =
          status === 'packed'
            ? 'ready_for_dispatch'
            : isFailedDelivery
              ? 'delivery_failed'
              : status === 'dispatched'
                ? 'dispatched'
                : status === 'out_for_delivery'
                  ? 'out_for_delivery'
                  : 'delivered';
        state.deliveries.push({
          id: generateId('dlv'),
          shopId: shop.id,
          orderId: order.id,
          orderNumber,
          customerName: customer.name,
          destination: `${address.line1}, ${address.city}, ${address.state} ${address.postalCode}`,
          status: dStatus,
          carrier: dStatus === 'ready_for_dispatch' ? '' : carrier,
          trackingRef: dStatus === 'ready_for_dispatch' ? '' : tracking,
          recipientName: dStatus === 'delivered' ? customer.name : undefined,
          notes: isFailedDelivery ? 'Recipient unavailable - re-attempt scheduled.' : order.notes,
          dispatchedAt: dStatus !== 'ready_for_dispatch' ? createdAt : undefined,
          deliveredAt: dStatus === 'delivered' ? isoDaysAgo(Math.max(0, daysAgo - 1)) : undefined,
          history: [
            { status: dStatus, note: isFailedDelivery ? 'Attempted delivery, no answer' : `Status: ${dStatus}`, actorId: disp.id, actorName: disp.name, timestamp: createdAt },
          ],
          updatedBy: disp.id,
          createdAt,
          updatedAt: createdAt,
        });
      }
    }

    // Returns & Refunds
    const returnPool = createdOrders.filter((o) => o.status === 'delivered' || o.status === 'returned');
    for (let i = 0; i < returnPool.length && i < sp.returnStatuses.length; i++) {
      const ord = returnPool[i];
      const items = itemsByOrder.get(ord.id) || [];
      const targetItem = items[0];
      if (!targetItem) continue;
      const rStatus = sp.returnStatuses[i];
      const isDamaged = sp.damagedReturnIndices.includes(i);
      const isDefective = sp.id === 'shop_style_avenue' && i === 5;
      state.counters.return += 1;
      const returnNumber = `RET-${state.counters.return}`;
      const ret: ReturnRecord = {
        id: generateId('ret'),
        shopId: shop.id,
        returnNumber,
        orderId: ord.id,
        orderNumber: ord.orderNumber,
        currency: ord.currency,
        locale: ord.locale,
        customerId: ord.customerId,
        customerName: ord.customerName,
        status: rStatus,
        reason: returnReasons[i % returnReasons.length],
        items: [
          {
            orderItemId: targetItem.id,
            productId: targetItem.productId,
            variantId: targetItem.variantId,
            sku: targetItem.sku,
            productName: targetItem.productName,
            quantity: 1,
            unitPrice: targetItem.unitPrice,
            lineRefundAmount: targetItem.unitPrice,
            condition: isDefective ? 'defective' : isDamaged ? 'damaged' : 'sellable',
            restocked: !isDamaged && !isDefective && (rStatus === 'received' || rStatus === 'refunded'),
          },
        ],
        requestedAmount: targetItem.unitPrice,
        approvedAmount: rStatus === 'requested' || rStatus === 'rejected' ? 0 : targetItem.unitPrice,
        reviewNote:
          rStatus === 'requested'
            ? ''
            : rStatus === 'rejected'
              ? 'Outside return window / missing original tags.'
              : isDamaged || isDefective
                ? 'Quarantined - excluded from sellable stock.'
                : 'Verified sellable condition.',
        requestedBy: salesUsers[i % salesUsers.length].id,
        requestedByName: salesUsers[i % salesUsers.length].name,
        reviewedBy: rStatus !== 'requested' ? owner.id : undefined,
        reviewedByName: rStatus !== 'requested' ? owner.name : undefined,
        reviewedAt: rStatus !== 'requested' ? isoDaysAgo(Math.max(1, 10 - i)) : undefined,
        receivedAt: rStatus === 'received' || rStatus === 'refunded' ? isoDaysAgo(Math.max(1, 8 - i)) : undefined,
        createdAt: isoDaysAgo(Math.max(1, 12 - i)),
        updatedAt: isoDaysAgo(Math.max(0, 6 - (i % 5))),
      };
      state.returns.push(ret);

      if (rStatus === 'refunded') {
        state.counters.refund += 1;
        const refund: RefundRecord = {
          id: generateId('ref'),
          shopId: shop.id,
          refundNumber: `REF-${state.counters.refund}`,
          returnId: ret.id,
          returnNumber,
          orderId: ord.id,
          orderNumber: ord.orderNumber,
          currency: ord.currency,
          locale: ord.locale,
          customerName: ord.customerName,
          amount: targetItem.unitPrice,
          method: i % 2 === 0 ? 'original_payment' : 'bank_transfer',
          reference: `PAY-REF-${sp.shortPrefix}-${90400 + i}`,
          note: 'Processed after return review.',
          processedBy: owner.id,
          processedByName: owner.name,
          processedAt: isoDaysAgo(Math.max(0, 5 - (i % 4))),
          createdAt: isoDaysAgo(Math.max(0, 5 - (i % 4))),
        };
        state.refunds.push(refund);
      }
    }

    // Repeat Order Templates
    for (let t = 0; t < sp.templateCount; t++) {
      const cust = customers[t % customers.length];
      const v1 = sellableVariants[(t * 5) % sellableVariants.length];
      const v2 = sellableVariants[(t * 5 + 1) % sellableVariants.length];
      state.repeatOrderTemplates.push({
        id: generateId('tpl'),
        shopId: shop.id,
        name: templateNames[t % templateNames.length],
        customerId: cust.id,
        customerName: cust.name,
        items: [
          { variantId: v1.id, sku: v1.sku, productName: productById.get(v1.productId)!.name, quantity: 2 },
          { variantId: v2.id, sku: v2.sku, productName: productById.get(v2.productId)!.name, quantity: 1 },
        ],
        discountType: t % 2 === 0 ? 'percentage' : 'none',
        discountValue: t % 2 === 0 ? 5 : 0,
        notes: `Recurring replenishment template for ${sp.name}.`,
        createdBy: salesUsers[t % salesUsers.length].id,
        createdAt: isoDaysAgo(30 - t * 3),
      });
    }

    // Store Notifications (6 per store = 30 total)
    const notifSpecs: Array<['order' | 'inventory' | 'delivery' | 'return' | 'system', string, string]> = [
      ['inventory', 'Low stock alert', `${lowStockCreated} SKU variants in ${sp.name} are at or below reorder levels.`],
      ['inventory', 'Out-of-stock SKUs', `${outOfStockCreated} variants require replenishment POs.`],
      ['return', 'Returns queue update', `${sp.returnStatuses.length} return record(s) logged across review stages.`],
      ['delivery', 'Fulfillment status', `${sp.failedDeliveryIndices.length > 0 ? `${sp.failedDeliveryIndices.length} failed delivery attempt(s) flagged.` : 'All dispatched orders on schedule.'}`],
      ['order', 'Active reservations', `${createdOrders.filter((o) => activeReserveStatuses.includes(o.status)).length} orders hold reserved stock.`],
      ['system', 'Store scenario ready', `${sp.name} initialized for ${sp.scenario} testing (${seedBatchId}).`],
    ];
    for (const [type, title, msg] of notifSpecs) {
      appendNotification(state, { shopId: shop.id, type, title, message: msg });
    }

    // Store Audit Logs (10 per store = 50 total)
    const auditActions: Array<[string, string, string, string]> = [
      ['SEED_INITIALIZED', 'shop', shop.id, `Initialized ${sp.name} (${sp.scenario}) with 175 products across 7 categories.`],
      ['STAFF_PROVISIONED', 'user', owner.id, `Provisioned ${storeUsers.length} staff accounts across Owner, Sales, and Dispatch roles.`],
      ['CUSTOMER_REGISTRY_SEEDED', 'customer', customers[0].id, `Seeded ${customers.length} Indian customer accounts with multi-address profiles.`],
      ['ORDER_BATCH_CONFIRMED', 'order', createdOrders[0].id, `Generated ${createdOrders.length} linked orders across lifecycle stages.`],
      ['RETURNS_LEDGER_READY', 'return', 'batch', `Seeded ${sp.returnStatuses.length} returns with refund validation.`],
    ];
    for (const [action, entityType, entityId, summary] of auditActions) {
      appendAuditLog(state, { shopId: shop.id, actor: owner, action, entityType, entityId, summary });
    }
    for (let i = 0; i < Math.min(5, createdOrders.length); i++) {
      const o = createdOrders[i];
      appendAuditLog(state, {
        shopId: shop.id,
        actor: salesUsers[i % salesUsers.length],
        action: 'ORDER_CREATED',
        entityType: 'order',
        entityId: o.id,
        summary: `Created ${o.orderNumber} for ${o.customerName} (${formatMoney(o.totalAmount, o.currency, o.locale)}).`,
      });
    }
  }

  state.seedMeta = {
    seedBatchId,
    seedNumber,
    environment,
    completedAt: new Date().toISOString(),
    version: 4,
  };

  // Self-verify before returning
  const report = verifyDatabaseIntegrity(state);
  if (!report.ok) {
    const failed = report.checks.filter((c) => !c.passed).map((c) => c.name).join('; ');
    throw new Error(`Dynamic seed verification failed: ${failed}`);
  }

  return state;
}
