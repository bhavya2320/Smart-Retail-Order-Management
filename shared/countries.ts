export interface CountryConfig {
  name: string;
  iso2: string;
  iso3: string;
  callingCode: string;
  currencyName: string;
  currencyCode: string;
  currencySymbol: string;
  defaultLocale: string;
  defaultDateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
  defaultTimezone: string;
  flag: string;
  postalLabel: string;
  regionLabel: string;
}

export interface IndianStateOption {
  name: string;
  code: string;
  gstCode: string;
  type: 'state' | 'ut';
}

export interface CurrencyConfig {
  code: string;
  name: string;
  symbol: string;
  sampleLocale: string;
}

// Centralized Top 50 Countries configuration - India MUST stay first.
export const COUNTRIES: CountryConfig[] = [
  { name: 'India', iso2: 'IN', iso3: 'IND', callingCode: '+91', currencyName: 'Indian Rupee', currencyCode: 'INR', currencySymbol: '₹', defaultLocale: 'en-IN', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Kolkata', flag: '🇮🇳', postalLabel: 'PIN code', regionLabel: 'State / UT' },
  { name: 'United States', iso2: 'US', iso3: 'USA', callingCode: '+1', currencyName: 'US Dollar', currencyCode: 'USD', currencySymbol: '$', defaultLocale: 'en-US', defaultDateFormat: 'MM/DD/YYYY', defaultTimezone: 'America/New_York', flag: '🇺🇸', postalLabel: 'ZIP code', regionLabel: 'State' },
  { name: 'United Kingdom', iso2: 'GB', iso3: 'GBR', callingCode: '+44', currencyName: 'Pound Sterling', currencyCode: 'GBP', currencySymbol: '£', defaultLocale: 'en-GB', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/London', flag: '🇬🇧', postalLabel: 'Postcode', regionLabel: 'County / Region' },
  { name: 'Canada', iso2: 'CA', iso3: 'CAN', callingCode: '+1', currencyName: 'Canadian Dollar', currencyCode: 'CAD', currencySymbol: 'CA$', defaultLocale: 'en-CA', defaultDateFormat: 'YYYY-MM-DD', defaultTimezone: 'America/Toronto', flag: '🇨🇦', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Australia', iso2: 'AU', iso3: 'AUS', callingCode: '+61', currencyName: 'Australian Dollar', currencyCode: 'AUD', currencySymbol: 'A$', defaultLocale: 'en-AU', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Australia/Sydney', flag: '🇦🇺', postalLabel: 'Postcode', regionLabel: 'State / Territory' },
  { name: 'United Arab Emirates', iso2: 'AE', iso3: 'ARE', callingCode: '+971', currencyName: 'UAE Dirham', currencyCode: 'AED', currencySymbol: 'AED', defaultLocale: 'en-AE', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Dubai', flag: '🇦🇪', postalLabel: 'PO Box / Postal', regionLabel: 'Emirate' },
  { name: 'Saudi Arabia', iso2: 'SA', iso3: 'SAU', callingCode: '+966', currencyName: 'Saudi Riyal', currencyCode: 'SAR', currencySymbol: 'SAR', defaultLocale: 'en-SA', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Riyadh', flag: '🇸🇦', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Singapore', iso2: 'SG', iso3: 'SGP', callingCode: '+65', currencyName: 'Singapore Dollar', currencyCode: 'SGD', currencySymbol: 'S$', defaultLocale: 'en-SG', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Singapore', flag: '🇸🇬', postalLabel: 'Postal code', regionLabel: 'District' },
  { name: 'Malaysia', iso2: 'MY', iso3: 'MYS', callingCode: '+60', currencyName: 'Malaysian Ringgit', currencyCode: 'MYR', currencySymbol: 'RM', defaultLocale: 'en-MY', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Kuala_Lumpur', flag: '🇲🇾', postalLabel: 'Postcode', regionLabel: 'State' },
  { name: 'Indonesia', iso2: 'ID', iso3: 'IDN', callingCode: '+62', currencyName: 'Indonesian Rupiah', currencyCode: 'IDR', currencySymbol: 'Rp', defaultLocale: 'id-ID', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Jakarta', flag: '🇮🇩', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Thailand', iso2: 'TH', iso3: 'THA', callingCode: '+66', currencyName: 'Thai Baht', currencyCode: 'THB', currencySymbol: '฿', defaultLocale: 'en-TH', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Bangkok', flag: '🇹🇭', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Philippines', iso2: 'PH', iso3: 'PHL', callingCode: '+63', currencyName: 'Philippine Peso', currencyCode: 'PHP', currencySymbol: '₱', defaultLocale: 'en-PH', defaultDateFormat: 'MM/DD/YYYY', defaultTimezone: 'Asia/Manila', flag: '🇵🇭', postalLabel: 'ZIP code', regionLabel: 'Province' },
  { name: 'Japan', iso2: 'JP', iso3: 'JPN', callingCode: '+81', currencyName: 'Japanese Yen', currencyCode: 'JPY', currencySymbol: '¥', defaultLocale: 'ja-JP', defaultDateFormat: 'YYYY-MM-DD', defaultTimezone: 'Asia/Tokyo', flag: '🇯🇵', postalLabel: 'Postal code', regionLabel: 'Prefecture' },
  { name: 'China', iso2: 'CN', iso3: 'CHN', callingCode: '+86', currencyName: 'Chinese Yuan', currencyCode: 'CNY', currencySymbol: '¥', defaultLocale: 'zh-CN', defaultDateFormat: 'YYYY-MM-DD', defaultTimezone: 'Asia/Shanghai', flag: '🇨🇳', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'South Korea', iso2: 'KR', iso3: 'KOR', callingCode: '+82', currencyName: 'South Korean Won', currencyCode: 'KRW', currencySymbol: '₩', defaultLocale: 'ko-KR', defaultDateFormat: 'YYYY-MM-DD', defaultTimezone: 'Asia/Seoul', flag: '🇰🇷', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Germany', iso2: 'DE', iso3: 'DEU', callingCode: '+49', currencyName: 'Euro', currencyCode: 'EUR', currencySymbol: '€', defaultLocale: 'de-DE', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Berlin', flag: '🇩🇪', postalLabel: 'Postal code', regionLabel: 'State' },
  { name: 'France', iso2: 'FR', iso3: 'FRA', callingCode: '+33', currencyName: 'Euro', currencyCode: 'EUR', currencySymbol: '€', defaultLocale: 'fr-FR', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Paris', flag: '🇫🇷', postalLabel: 'Postal code', regionLabel: 'Region' },
  { name: 'Italy', iso2: 'IT', iso3: 'ITA', callingCode: '+39', currencyName: 'Euro', currencyCode: 'EUR', currencySymbol: '€', defaultLocale: 'it-IT', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Rome', flag: '🇮🇹', postalLabel: 'CAP / Postal', regionLabel: 'Province / Region' },
  { name: 'Spain', iso2: 'ES', iso3: 'ESP', callingCode: '+34', currencyName: 'Euro', currencyCode: 'EUR', currencySymbol: '€', defaultLocale: 'es-ES', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Madrid', flag: '🇪🇸', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Netherlands', iso2: 'NL', iso3: 'NLD', callingCode: '+31', currencyName: 'Euro', currencyCode: 'EUR', currencySymbol: '€', defaultLocale: 'nl-NL', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Amsterdam', flag: '🇳🇱', postalLabel: 'Postcode', regionLabel: 'Province' },
  { name: 'Switzerland', iso2: 'CH', iso3: 'CHE', callingCode: '+41', currencyName: 'Swiss Franc', currencyCode: 'CHF', currencySymbol: 'CHF', defaultLocale: 'de-CH', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Zurich', flag: '🇨🇭', postalLabel: 'Postal code', regionLabel: 'Canton' },
  { name: 'Sweden', iso2: 'SE', iso3: 'SWE', callingCode: '+46', currencyName: 'Swedish Krona', currencyCode: 'SEK', currencySymbol: 'kr', defaultLocale: 'sv-SE', defaultDateFormat: 'YYYY-MM-DD', defaultTimezone: 'Europe/Stockholm', flag: '🇸🇪', postalLabel: 'Postal code', regionLabel: 'County' },
  { name: 'Norway', iso2: 'NO', iso3: 'NOR', callingCode: '+47', currencyName: 'Norwegian Krone', currencyCode: 'NOK', currencySymbol: 'kr', defaultLocale: 'nb-NO', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Oslo', flag: '🇳🇴', postalLabel: 'Postal code', regionLabel: 'County' },
  { name: 'Denmark', iso2: 'DK', iso3: 'DNK', callingCode: '+45', currencyName: 'Danish Krone', currencyCode: 'DKK', currencySymbol: 'kr', defaultLocale: 'da-DK', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Copenhagen', flag: '🇩🇰', postalLabel: 'Postal code', regionLabel: 'Region' },
  { name: 'Ireland', iso2: 'IE', iso3: 'IRL', callingCode: '+353', currencyName: 'Euro', currencyCode: 'EUR', currencySymbol: '€', defaultLocale: 'en-IE', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Dublin', flag: '🇮🇪', postalLabel: 'Eircode', regionLabel: 'County' },
  { name: 'New Zealand', iso2: 'NZ', iso3: 'NZL', callingCode: '+64', currencyName: 'New Zealand Dollar', currencyCode: 'NZD', currencySymbol: 'NZ$', defaultLocale: 'en-NZ', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Pacific/Auckland', flag: '🇳🇿', postalLabel: 'Postcode', regionLabel: 'Region' },
  { name: 'South Africa', iso2: 'ZA', iso3: 'ZAF', callingCode: '+27', currencyName: 'South African Rand', currencyCode: 'ZAR', currencySymbol: 'R', defaultLocale: 'en-ZA', defaultDateFormat: 'YYYY-MM-DD', defaultTimezone: 'Africa/Johannesburg', flag: '🇿🇦', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Brazil', iso2: 'BR', iso3: 'BRA', callingCode: '+55', currencyName: 'Brazilian Real', currencyCode: 'BRL', currencySymbol: 'R$', defaultLocale: 'pt-BR', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'America/Sao_Paulo', flag: '🇧🇷', postalLabel: 'CEP', regionLabel: 'State' },
  { name: 'Mexico', iso2: 'MX', iso3: 'MEX', callingCode: '+52', currencyName: 'Mexican Peso', currencyCode: 'MXN', currencySymbol: 'MX$', defaultLocale: 'es-MX', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'America/Mexico_City', flag: '🇲🇽', postalLabel: 'Postal code', regionLabel: 'State' },
  { name: 'Argentina', iso2: 'AR', iso3: 'ARG', callingCode: '+54', currencyName: 'Argentine Peso', currencyCode: 'ARS', currencySymbol: 'AR$', defaultLocale: 'es-AR', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'America/Argentina/Buenos_Aires', flag: '🇦🇷', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Turkey', iso2: 'TR', iso3: 'TUR', callingCode: '+90', currencyName: 'Turkish Lira', currencyCode: 'TRY', currencySymbol: '₺', defaultLocale: 'tr-TR', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Istanbul', flag: '🇹🇷', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Bangladesh', iso2: 'BD', iso3: 'BGD', callingCode: '+880', currencyName: 'Bangladeshi Taka', currencyCode: 'BDT', currencySymbol: '৳', defaultLocale: 'en-BD', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Dhaka', flag: '🇧🇩', postalLabel: 'Postal code', regionLabel: 'Division' },
  { name: 'Pakistan', iso2: 'PK', iso3: 'PAK', callingCode: '+92', currencyName: 'Pakistani Rupee', currencyCode: 'PKR', currencySymbol: 'Rs', defaultLocale: 'en-PK', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Karachi', flag: '🇵🇰', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Sri Lanka', iso2: 'LK', iso3: 'LKA', callingCode: '+94', currencyName: 'Sri Lankan Rupee', currencyCode: 'LKR', currencySymbol: 'Rs', defaultLocale: 'en-LK', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Colombo', flag: '🇱🇰', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Nepal', iso2: 'NP', iso3: 'NPL', callingCode: '+977', currencyName: 'Nepalese Rupee', currencyCode: 'NPR', currencySymbol: 'Rs', defaultLocale: 'en-NP', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Kathmandu', flag: '🇳🇵', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Bhutan', iso2: 'BT', iso3: 'BTN', callingCode: '+975', currencyName: 'Bhutanese Ngultrum', currencyCode: 'BTN', currencySymbol: 'Nu.', defaultLocale: 'en-BT', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Thimphu', flag: '🇧🇹', postalLabel: 'Postal code', regionLabel: 'Dzongkhag' },
  { name: 'Qatar', iso2: 'QA', iso3: 'QAT', callingCode: '+974', currencyName: 'Qatari Riyal', currencyCode: 'QAR', currencySymbol: 'QAR', defaultLocale: 'en-QA', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Qatar', flag: '🇶🇦', postalLabel: 'Postal code', regionLabel: 'Municipality' },
  { name: 'Kuwait', iso2: 'KW', iso3: 'KWT', callingCode: '+965', currencyName: 'Kuwaiti Dinar', currencyCode: 'KWD', currencySymbol: 'KD', defaultLocale: 'en-KW', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Kuwait', flag: '🇰🇼', postalLabel: 'Postal code', regionLabel: 'Governorate' },
  { name: 'Oman', iso2: 'OM', iso3: 'OMN', callingCode: '+968', currencyName: 'Omani Rial', currencyCode: 'OMR', currencySymbol: 'OMR', defaultLocale: 'en-OM', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Muscat', flag: '🇴🇲', postalLabel: 'Postal code', regionLabel: 'Governorate' },
  { name: 'Bahrain', iso2: 'BH', iso3: 'BHR', callingCode: '+973', currencyName: 'Bahraini Dinar', currencyCode: 'BHD', currencySymbol: 'BD', defaultLocale: 'en-BH', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Bahrain', flag: '🇧🇭', postalLabel: 'Postal code', regionLabel: 'Governorate' },
  { name: 'Egypt', iso2: 'EG', iso3: 'EGY', callingCode: '+20', currencyName: 'Egyptian Pound', currencyCode: 'EGP', currencySymbol: 'E£', defaultLocale: 'en-EG', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Africa/Cairo', flag: '🇪🇬', postalLabel: 'Postal code', regionLabel: 'Governorate' },
  { name: 'Nigeria', iso2: 'NG', iso3: 'NGA', callingCode: '+234', currencyName: 'Nigerian Naira', currencyCode: 'NGN', currencySymbol: '₦', defaultLocale: 'en-NG', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Africa/Lagos', flag: '🇳🇬', postalLabel: 'Postal code', regionLabel: 'State' },
  { name: 'Kenya', iso2: 'KE', iso3: 'KEN', callingCode: '+254', currencyName: 'Kenyan Shilling', currencyCode: 'KES', currencySymbol: 'KSh', defaultLocale: 'en-KE', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Africa/Nairobi', flag: '🇰🇪', postalLabel: 'Postal code', regionLabel: 'County' },
  { name: 'Ghana', iso2: 'GH', iso3: 'GHA', callingCode: '+233', currencyName: 'Ghanaian Cedi', currencyCode: 'GHS', currencySymbol: 'GH₵', defaultLocale: 'en-GH', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Africa/Accra', flag: '🇬🇭', postalLabel: 'Digital address', regionLabel: 'Region' },
  { name: 'Vietnam', iso2: 'VN', iso3: 'VNM', callingCode: '+84', currencyName: 'Vietnamese Dong', currencyCode: 'VND', currencySymbol: '₫', defaultLocale: 'vi-VN', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Ho_Chi_Minh', flag: '🇻🇳', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Cambodia', iso2: 'KH', iso3: 'KHM', callingCode: '+855', currencyName: 'Cambodian Riel', currencyCode: 'KHR', currencySymbol: '៛', defaultLocale: 'en-KH', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Asia/Phnom_Penh', flag: '🇰🇭', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Poland', iso2: 'PL', iso3: 'POL', callingCode: '+48', currencyName: 'Polish Zloty', currencyCode: 'PLN', currencySymbol: 'zł', defaultLocale: 'pl-PL', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Warsaw', flag: '🇵🇱', postalLabel: 'Postal code', regionLabel: 'Voivodeship' },
  { name: 'Portugal', iso2: 'PT', iso3: 'PRT', callingCode: '+351', currencyName: 'Euro', currencyCode: 'EUR', currencySymbol: '€', defaultLocale: 'pt-PT', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Lisbon', flag: '🇵🇹', postalLabel: 'Postal code', regionLabel: 'District' },
  { name: 'Belgium', iso2: 'BE', iso3: 'BEL', callingCode: '+32', currencyName: 'Euro', currencyCode: 'EUR', currencySymbol: '€', defaultLocale: 'fr-BE', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Brussels', flag: '🇧🇪', postalLabel: 'Postal code', regionLabel: 'Province' },
  { name: 'Austria', iso2: 'AT', iso3: 'AUT', callingCode: '+43', currencyName: 'Euro', currencyCode: 'EUR', currencySymbol: '€', defaultLocale: 'de-AT', defaultDateFormat: 'DD/MM/YYYY', defaultTimezone: 'Europe/Vienna', flag: '🇦🇹', postalLabel: 'Postal code', regionLabel: 'State' },
];

export const DEFAULT_COUNTRY: CountryConfig = COUNTRIES[0];
export const DEFAULT_COUNTRY_CODE = 'IN';
export const DEFAULT_CURRENCY_CODE = 'INR';
export const DEFAULT_LOCALE = 'en-IN';
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_DATE_FORMAT = 'DD/MM/YYYY' as const;
export const DEFAULT_GST_RATES = [0, 5, 12, 18, 28];

export const INDIAN_STATES_AND_UTS: IndianStateOption[] = [
  { name: 'Andhra Pradesh', code: 'AP', gstCode: '37', type: 'state' },
  { name: 'Arunachal Pradesh', code: 'AR', gstCode: '12', type: 'state' },
  { name: 'Assam', code: 'AS', gstCode: '18', type: 'state' },
  { name: 'Bihar', code: 'BR', gstCode: '10', type: 'state' },
  { name: 'Chhattisgarh', code: 'CG', gstCode: '22', type: 'state' },
  { name: 'Goa', code: 'GA', gstCode: '30', type: 'state' },
  { name: 'Gujarat', code: 'GJ', gstCode: '24', type: 'state' },
  { name: 'Haryana', code: 'HR', gstCode: '06', type: 'state' },
  { name: 'Himachal Pradesh', code: 'HP', gstCode: '02', type: 'state' },
  { name: 'Jharkhand', code: 'JH', gstCode: '20', type: 'state' },
  { name: 'Karnataka', code: 'KA', gstCode: '29', type: 'state' },
  { name: 'Kerala', code: 'KL', gstCode: '32', type: 'state' },
  { name: 'Madhya Pradesh', code: 'MP', gstCode: '23', type: 'state' },
  { name: 'Maharashtra', code: 'MH', gstCode: '27', type: 'state' },
  { name: 'Manipur', code: 'MN', gstCode: '14', type: 'state' },
  { name: 'Meghalaya', code: 'ML', gstCode: '17', type: 'state' },
  { name: 'Mizoram', code: 'MZ', gstCode: '15', type: 'state' },
  { name: 'Nagaland', code: 'NL', gstCode: '13', type: 'state' },
  { name: 'Odisha', code: 'OD', gstCode: '21', type: 'state' },
  { name: 'Punjab', code: 'PB', gstCode: '03', type: 'state' },
  { name: 'Rajasthan', code: 'RJ', gstCode: '08', type: 'state' },
  { name: 'Sikkim', code: 'SK', gstCode: '11', type: 'state' },
  { name: 'Tamil Nadu', code: 'TN', gstCode: '33', type: 'state' },
  { name: 'Telangana', code: 'TS', gstCode: '36', type: 'state' },
  { name: 'Tripura', code: 'TR', gstCode: '16', type: 'state' },
  { name: 'Uttar Pradesh', code: 'UP', gstCode: '09', type: 'state' },
  { name: 'Uttarakhand', code: 'UK', gstCode: '05', type: 'state' },
  { name: 'West Bengal', code: 'WB', gstCode: '19', type: 'state' },
  { name: 'Andaman and Nicobar Islands', code: 'AN', gstCode: '35', type: 'ut' },
  { name: 'Chandigarh', code: 'CH', gstCode: '04', type: 'ut' },
  { name: 'Dadra and Nagar Haveli and Daman and Diu', code: 'DN', gstCode: '26', type: 'ut' },
  { name: 'Delhi', code: 'DL', gstCode: '07', type: 'ut' },
  { name: 'Jammu and Kashmir', code: 'JK', gstCode: '01', type: 'ut' },
  { name: 'Ladakh', code: 'LA', gstCode: '38', type: 'ut' },
  { name: 'Lakshadweep', code: 'LD', gstCode: '31', type: 'ut' },
  { name: 'Puducherry', code: 'PY', gstCode: '34', type: 'ut' },
];

export const REGION_OPTIONS_BY_COUNTRY: Record<string, string[]> = {
  IN: INDIAN_STATES_AND_UTS.map((s) => s.name),
  US: [
    'Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut',
    'Delaware', 'District of Columbia', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois',
    'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts',
    'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada',
    'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota',
    'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina',
    'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington',
    'West Virginia', 'Wisconsin', 'Wyoming',
  ],
  GB: [
    'England', 'Scotland', 'Wales', 'Northern Ireland', 'Greater London',
    'West Midlands', 'Greater Manchester', 'West Yorkshire', 'Kent', 'Surrey',
  ],
  CA: [
    'Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland and Labrador',
    'Northwest Territories', 'Nova Scotia', 'Nunavut', 'Ontario', 'Prince Edward Island',
    'Quebec', 'Saskatchewan', 'Yukon',
  ],
  AU: [
    'New South Wales', 'Victoria', 'Queensland', 'Western Australia',
    'South Australia', 'Tasmania', 'Australian Capital Territory', 'Northern Territory',
  ],
  AE: [
    'Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah',
  ],
  SG: ['Central', 'East', 'North', 'North-East', 'West'],
  MY: [
    'Johor', 'Kedah', 'Kelantan', 'Kuala Lumpur', 'Melaka', 'Negeri Sembilan',
    'Pahang', 'Penang', 'Perak', 'Perlis', 'Sabah', 'Sarawak', 'Selangor', 'Terengganu',
  ],
};

const countryByIso2 = new Map<string, CountryConfig>(COUNTRIES.map((c) => [c.iso2.toUpperCase(), c]));
const countryByIso3 = new Map<string, CountryConfig>(COUNTRIES.map((c) => [c.iso3.toUpperCase(), c]));
const countryByName = new Map<string, CountryConfig>(COUNTRIES.map((c) => [c.name.toLowerCase(), c]));

export const SUPPORTED_CURRENCIES: CurrencyConfig[] = (() => {
  const seen = new Set<string>();
  const list: CurrencyConfig[] = [];
  for (const c of COUNTRIES) {
    if (seen.has(c.currencyCode)) continue;
    seen.add(c.currencyCode);
    list.push({
      code: c.currencyCode,
      name: c.currencyName,
      symbol: c.currencySymbol,
      sampleLocale: c.defaultLocale,
    });
  }
  return list;
})();

const currencyByCode = new Map<string, CurrencyConfig>(
  SUPPORTED_CURRENCIES.map((c) => [c.code.toUpperCase(), c])
);

export function getCountryByIso2(iso2?: string | null): CountryConfig | undefined {
  if (!iso2) return undefined;
  return countryByIso2.get(iso2.trim().toUpperCase());
}

export function resolveCountry(input?: string | null): CountryConfig {
  if (!input) return DEFAULT_COUNTRY;
  const trimmed = input.trim();
  if (!trimmed) return DEFAULT_COUNTRY;
  const upper = trimmed.toUpperCase();
  if (countryByIso2.has(upper)) return countryByIso2.get(upper)!;
  if (countryByIso3.has(upper)) return countryByIso3.get(upper)!;
  if (countryByName.has(trimmed.toLowerCase())) return countryByName.get(trimmed.toLowerCase())!;
  return DEFAULT_COUNTRY;
}

export function getCurrencyMeta(currencyCode?: string | null): CurrencyConfig {
  if (!currencyCode) return SUPPORTED_CURRENCIES[0];
  return currencyByCode.get(currencyCode.trim().toUpperCase()) || SUPPORTED_CURRENCIES[0];
}

export function searchCountries(query: string): CountryConfig[] {
  const q = query.trim().toLowerCase();
  if (!q) return COUNTRIES;
  const qNoPlus = q.replace(/^\+/, '');
  return COUNTRIES.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.iso2.toLowerCase().includes(q) ||
      c.iso3.toLowerCase().includes(q) ||
      c.callingCode.includes(q) ||
      c.callingCode.replace(/^\+/, '').startsWith(qNoPlus) ||
      c.currencyCode.toLowerCase().includes(q) ||
      c.currencyName.toLowerCase().includes(q)
  );
}

export function getStatesForCountry(iso2?: string | null): string[] {
  const code = (iso2 || DEFAULT_COUNTRY_CODE).trim().toUpperCase();
  return REGION_OPTIONS_BY_COUNTRY[code] || [];
}

export function findIndianStateByNameOrCode(input?: string | null): IndianStateOption | undefined {
  if (!input) return undefined;
  const clean = input.trim().toLowerCase();
  if (!clean) return undefined;
  return INDIAN_STATES_AND_UTS.find(
    (s) => s.name.toLowerCase() === clean || s.code.toLowerCase() === clean || s.gstCode === clean
  );
}

export function isSupportedCurrency(code?: string | null): boolean {
  if (!code) return false;
  return currencyByCode.has(code.trim().toUpperCase());
}

export function isSupportedCountryCode(iso2?: string | null): boolean {
  if (!iso2) return false;
  return countryByIso2.has(iso2.trim().toUpperCase());
}
