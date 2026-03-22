const jwt = require("jsonwebtoken");
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

dotenv.config();

// ─── Configuration ──────────────────────────────────────────────────────────
const KEY_ID = process.env.APPSTORE_KEY_ID; // Your App Store Connect API Key ID
const ISSUER_ID = process.env.APPSTORE_ISSUER_ID; // Your Issuer ID
const PRIVATE_KEY_PATH =
    process.env.APPSTORE_PRIVATE_KEY_PATH || "./AppStoreConnectAuthKey.p8"; // Path to .p8 key
const APP_ID = process.env.APPSTORE_APP_ID; // Your App's Apple ID

const BASE_URL = "https://api.appstoreconnect.apple.com";

// ─── JWT Token Generation (cached) ──────────────────────────────────────────
let cachedToken = null;
let tokenExpiresAt = 0;

function generateToken() {
    const now = Math.floor(Date.now() / 1000);

    // Reuse cached token if it has more than 2 minutes left
    if (cachedToken && now < tokenExpiresAt - 120) {
        return cachedToken;
    }

    const privateKey = fs.readFileSync(path.resolve(PRIVATE_KEY_PATH), "utf8");
    const exp = now + 20 * 60; // 20 minutes

    const payload = {
        iss: ISSUER_ID,
        iat: now,
        exp: exp,
        aud: "appstoreconnect-v1",
    };

    cachedToken = jwt.sign(payload, privateKey, {
        algorithm: "ES256",
        header: {
            alg: "ES256",
            kid: KEY_ID,
            typ: "JWT",
        },
    });
    tokenExpiresAt = exp;

    return cachedToken;
}

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── API Helper ─────────────────────────────────────────────────────────────
async function apiRequest(method, endpoint, body = null) {
    // Small delay between requests to avoid rate limiting
    await delay(1000);

    const token = generateToken();
    const url = `${BASE_URL}${endpoint}`;

    const options = {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
        },
    };

    if (body) {
        options.body = JSON.stringify(body);
    }

    const response = await fetch(url, options);
    const data = await response.json();

    if (!response.ok) {
        console.error(
            `❌ ${method} ${endpoint} failed:`,
            JSON.stringify(data, null, 2)
        );
        throw new Error(`API request failed: ${response.status}`);
    }

    console.log(`✅ ${method} ${endpoint} succeeded`);
    return data;
}

// Same as apiRequest but returns { status, data } without throwing on errors
async function apiRequestSafe(method, endpoint, body = null) {
    await delay(1000);
    const token = generateToken();
    const url = `${BASE_URL}${endpoint}`;
    const options = {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
        },
    };
    if (body) {
        options.body = JSON.stringify(body);
    }
    const response = await fetch(url, options);
    const data = await response.json();
    return { status: response.status, ok: response.ok, data };
}

// ─── Step 1: Create Subscription Group (or find existing) ──────────────────
async function createSubscriptionGroup(referenceName, createIfMissing = true) {
    console.log(`\n📦 ${createIfMissing ? "Creating" : "Looking up"} subscription group: ${referenceName}`);
    if (!createIfMissing) {
        const existing = await findExistingGroup(referenceName);
        if (existing) {
            console.log(`   ✅ Found existing — Group ID: ${existing}`);
            return existing;
        }
        throw new Error(`Group "${referenceName}" does not exist and creation is disabled`);
    }

    const body = {
        data: {
            type: "subscriptionGroups",
            attributes: {
                referenceName: referenceName,
            },
            relationships: {
                app: {
                    data: {
                        type: "apps",
                        id: APP_ID,
                    },
                },
            },
        },
    };

    const result = await apiRequestSafe("POST", "/v1/subscriptionGroups", body);

    if (result.ok) {
        const groupId = result.data.data.id;
        console.log(`   ✅ Created — Group ID: ${groupId}`);
        return groupId;
    }

    if (result.status === 409) {
        console.log(`   ⚠️ Group already exists, looking it up...`);
        const existing = await findExistingGroup(referenceName);
        if (existing) {
            console.log(`   ✅ Found existing — Group ID: ${existing}`);
            return existing;
        }
        throw new Error(`Group "${referenceName}" reported as duplicate but could not be found`);
    }

    throw new Error(`Failed to create subscription group: ${result.status}`);
}

async function findExistingGroup(referenceName) {
    let nextUrl = `/v1/apps/${APP_ID}/subscriptionGroups?limit=200`;
    while (nextUrl) {
        const result = await apiRequest("GET", nextUrl);
        const match = result.data.find(g => g.attributes.referenceName === referenceName);
        if (match) return match.id;
        const nextLink = result.links?.next;
        nextUrl = nextLink ? nextLink.replace(BASE_URL, "") : null;
    }
    return null;
}

// ─── Step 2: Add Subscription Group Localizations ───────────────────────────
async function addGroupLocalizations(groupId) {
    console.log("\n🌍 Adding subscription group localizations...");

    for (const loc of groupLocalizations) {
        console.log(`   Adding locale: ${loc.locale}`);
        const body = {
            data: {
                type: "subscriptionGroupLocalizations",
                attributes: {
                    locale: loc.locale,
                    name: loc.name,
                    customAppName: loc.customAppName,
                },
                relationships: {
                    subscriptionGroup: {
                        data: {
                            type: "subscriptionGroups",
                            id: groupId,
                        },
                    },
                },
            },
        };

        const result = await apiRequestSafe("POST", "/v1/subscriptionGroupLocalizations", body);
        if (result.ok) {
            console.log(`   ✅ ${loc.locale} added`);
        } else if (result.status === 409) {
            console.log(`   ⚠️ ${loc.locale} already exists, skipping`);
        } else {
            console.error(`   ❌ ${loc.locale} failed (${result.status})`);
            throw new Error(`Failed to add group localization ${loc.locale}: ${result.status}`);
        }
    }
}

// ─── Step 3: Create Subscription (or find existing) ────────────────────────
async function createSubscription(groupId, referenceName, productId, period, groupLevel, createIfMissing = true) {
    console.log(`\n📝 ${createIfMissing ? "Creating" : "Looking up"} subscription: ${referenceName} (${productId})`);

    if (!createIfMissing) {
        const existing = await findExistingSubscription(groupId, productId);
        if (existing) {
            console.log(`   ✅ Found existing — Subscription ID: ${existing}`);
            return existing;
        }
        throw new Error(`Subscription ${productId} reported as duplicate but could not be found`);

    }

    const body = {
        data: {
            type: "subscriptions",
            attributes: {
                name: referenceName,
                productId: productId,
                subscriptionPeriod: period,
                familySharable: false,
                groupLevel: groupLevel,
            },
            relationships: {
                group: {
                    data: {
                        type: "subscriptionGroups",
                        id: groupId,
                    },
                },
            },
        },
    };

    const result = await apiRequestSafe("POST", "/v1/subscriptions", body);

    if (result.ok) {
        const subscriptionId = result.data.data.id;
        console.log(`   ✅ Created — Subscription ID: ${subscriptionId}`);
        return subscriptionId;
    }

    // If 409 duplicate, find the existing subscription by productId
    if (result.status === 409) {
        console.log(`   ⚠️ Subscription already exists, looking it up...`);
        const existing = await findExistingSubscription(groupId, productId);
        if (existing) {
            console.log(`   ✅ Found existing — Subscription ID: ${existing}`);
            return existing;
        }
        throw new Error(`Subscription ${productId} reported as duplicate but could not be found`);
    }

    throw new Error(`Failed to create subscription: ${result.status}`);
}

async function findExistingSubscription(groupId, productId) {
    let nextUrl = `/v1/subscriptionGroups/${groupId}/subscriptions?limit=200`;
    while (nextUrl) {
        const result = await apiRequest("GET", nextUrl);
        const match = result.data.find(sub => sub.attributes.productId === productId);
        if (match) return match.id;
        const nextLink = result.links?.next;
        nextUrl = nextLink ? nextLink.replace(BASE_URL, "") : null;
    }
    return null;
}

// ─── Step 4: Add Subscription Localizations ─────────────────────────────────
async function addSubscriptionLocalizations(subscriptionId, localizations) {
    console.log("\n🌍 Adding subscription localizations...");

    for (const loc of localizations) {
        console.log(`   Adding locale: ${loc.locale}`);
        const body = {
            data: {
                type: "subscriptionLocalizations",
                attributes: {
                    locale: loc.locale,
                    name: loc.name,
                    description: loc.description,
                },
                relationships: {
                    subscription: {
                        data: {
                            type: "subscriptions",
                            id: subscriptionId,
                        },
                    },
                },
            },
        };

        const result = await apiRequestSafe("POST", "/v1/subscriptionLocalizations", body);
        if (result.ok) {
            console.log(`   ✅ ${loc.locale} added`);
        } else if (result.status === 409) {
            console.log(`   ⚠️ ${loc.locale} already exists, skipping`);
        } else {
            console.error(`   ❌ ${loc.locale} failed (${result.status})`);
            throw new Error(`Failed to add subscription localization ${loc.locale}: ${result.status}`);
        }
    }
}

// ─── Step 5: Set Subscription Availability (make it available in all territories) ─────

async function setSubscriptionAvailability(subscriptionId) {
    console.log(`\n🌐 Setting subscription availability to all territories...`);

    // Get all available territory IDs
    let territories = [];
    let nextUrl = `/v1/subscriptions/${subscriptionId}/pricePoints?include=territory&limit=200`;
    const seenTerritories = new Set();

    while (nextUrl) {
        const result = await apiRequest("GET", nextUrl);
        if (result.included) {
            for (const inc of result.included) {
                if (inc.type === "territories" && !seenTerritories.has(inc.id)) {
                    seenTerritories.add(inc.id);
                    territories.push({ type: "territories", id: inc.id });
                }
            }
        }
        const nextLink = result.links?.next;
        nextUrl = nextLink ? nextLink.replace(BASE_URL, "") : null;
    }

    console.log(`   Found ${territories.length} territories`);

    // Set availability for all territories
    const body = {
        data: {
            type: "subscriptionAvailabilities",
            attributes: {
                availableInNewTerritories: true,
            },
            relationships: {
                subscription: {
                    data: {
                        type: "subscriptions",
                        id: subscriptionId,
                    },
                },
                availableTerritories: {
                    data: territories,
                },
            },
        },
    };

    const result = await apiRequestSafe("POST", `/v1/subscriptionAvailabilities`, body);
    if (result.ok) {
        console.log(`   ✅ Availability set to all ${territories.length} territories`);
    } else if (result.status === 409) {
        console.log(`   ⚠️ Availability already configured, skipping`);
    } else {
        console.error(`   ❌ Failed to set availability (${result.status}):`, JSON.stringify(result.data, null, 2));
        throw new Error(`Failed to set subscription availability: ${result.status}`);
    }
}

// ─── Step 6: Set Subscription Price ─────────────────────────────────────────
async function setSubscriptionPrice(subscriptionId, priceInEuros) {
    console.log(`\n💰 Setting price to ${priceInEuros}€...`);

    if (!availablePrice.includes(priceInEuros)) {
        console.error(
            `❌ Price ${priceInEuros}€ is not in the list of available prices:` +
            `\n   ${availablePrice.join(", ")}`
        );
        throw new Error(`Invalid price: ${priceInEuros}€`);
    }

    // Fetch all price points for FRA territory (paginated)
    const targetPriceMills = Math.round(priceInEuros * 1000);
    let pricePoint = null;
    let nextUrl = `/v1/subscriptions/${subscriptionId}/pricePoints?filter[territory]=FRA&include=territory&limit=200`;



    while (nextUrl && !pricePoint) {
        const pricePointsResult = await apiRequest("GET", nextUrl);

        pricePoint = pricePointsResult.data.find((pp) => {
            const ppPriceMills = Math.round(
                parseFloat(pp.attributes.customerPrice) * 1000
            );
            return ppPriceMills === targetPriceMills;
        });

        // Get next page URL if available
        const nextLink = pricePointsResult.links?.next;
        if (nextLink && !pricePoint) {
            nextUrl = nextLink.replace(BASE_URL, "");
        } else {
            nextUrl = null;
        }
    }

    if (!pricePoint) {
        throw new Error(`Price point not found for ${priceInEuros}€`);
    }

    console.log(`   Found price point: ${pricePoint.id} (${pricePoint.attributes.customerPrice}€)`);

    // Create subscription price using the base territory price point
    const body = {
        data: {
            type: "subscriptionPrices",
            attributes: {
                startDate: null, // Immediate
                preserveCurrentPrice: false,
            },
            relationships: {
                subscription: {
                    data: {
                        type: "subscriptions",
                        id: subscriptionId,
                    },
                },
                subscriptionPricePoint: {
                    data: {
                        type: "subscriptionPricePoints",
                        id: pricePoint.id,
                    },
                },
            },
        },
    };

    const result = await apiRequestSafe("POST", "/v1/subscriptionPrices", body);
    if (result.ok) {
        console.log(`   ✅ Price set to ${priceInEuros}€`);
    } else if (result.status === 409) {
        console.log(`   ⚠️ Price already set, skipping`);
    } else {
        console.error(`   ❌ Failed to set price (${result.status}):`, JSON.stringify(result.data, null, 2));
        throw new Error(`Failed to set subscription price: ${result.status}`);
    }
}

// ─── Shared Localizations (same translations for all subscriptions) ──────────
const weeklyLocalizations = [
    { locale: "ar-SA", name: "subscription name", description: "subscription description" },
    { locale: "ca", name: "subscription name", description: "subscription description" },
    { locale: "cs", name: "subscription name", description: "subscription description" },
    { locale: "da", name: "subscription name", description: "subscription description" },
    { locale: "de-DE", name: "subscription name", description: "subscription description" },
    { locale: "el", name: "subscription name", description: "subscription description" },
    { locale: "en-AU", name: "subscription name", description: "subscription description" },
    { locale: "en-CA", name: "subscription name", description: "subscription description" },
    { locale: "en-GB", name: "subscription name", description: "subscription description" },
    { locale: "en-US", name: "subscription name", description: "subscription description" },
    { locale: "es-ES", name: "subscription name", description: "subscription description" },
    { locale: "es-MX", name: "subscription name", description: "subscription description" },
    { locale: "fi", name: "subscription name", description: "subscription description" },
    { locale: "fr-CA", name: "subscription name", description: "subscription description" },
    { locale: "fr-FR", name: "subscription name", description: "subscription description" },
    { locale: "he", name: "subscription name", description: "subscription description" },
    { locale: "hi", name: "subscription name", description: "subscription description" },
    { locale: "hr", name: "subscription name", description: "subscription description" },
    { locale: "hu", name: "subscription name", description: "subscription description" },
    { locale: "id", name: "subscription name", description: "subscription description" },
    { locale: "it", name: "subscription name", description: "subscription description" },
    { locale: "ja", name: "subscription name", description: "subscription description" },
    { locale: "ko", name: "subscription name", description: "subscription description" },
    { locale: "ms", name: "subscription name", description: "subscription description" },
    { locale: "nl-NL", name: "subscription name", description: "subscription description" },
    { locale: "no", name: "subscription name", description: "subscription description" },
    { locale: "pl", name: "subscription name", description: "subscription description" },
    { locale: "pt-BR", name: "subscription name", description: "subscription description" },
    { locale: "pt-PT", name: "subscription name", description: "subscription description" },
    { locale: "ro", name: "subscription name", description: "subscription description" },
    { locale: "ru", name: "subscription name", description: "subscription description" },
    { locale: "sk", name: "subscription name", description: "subscription description" },
    { locale: "sv", name: "subscription name", description: "subscription description" },
    { locale: "th", name: "subscription name", description: "subscription description" },
    { locale: "tr", name: "subscription name", description: "subscription description" },
    { locale: "uk", name: "subscription name", description: "subscription description" },
    { locale: "vi", name: "subscription name", description: "subscription description" },
    { locale: "zh-Hans", name: "subscription name", description: "subscription description" },
    { locale: "zh-Hant", name: "subscription name", description: "subscription description" },
];

const monthlyLocalizations = [
    { locale: "ar-SA", name: "subscription name", description: "subscription description" },
    { locale: "ca", name: "subscription name", description: "subscription description" },
    { locale: "cs", name: "subscription name", description: "subscription description" },
    { locale: "da", name: "subscription name", description: "subscription description" },
    { locale: "de-DE", name: "subscription name", description: "subscription description" },
    { locale: "el", name: "subscription name", description: "subscription description" },
    { locale: "en-AU", name: "subscription name", description: "subscription description" },
    { locale: "en-CA", name: "subscription name", description: "subscription description" },
    { locale: "en-GB", name: "subscription name", description: "subscription description" },
    { locale: "en-US", name: "subscription name", description: "subscription description" },
    { locale: "es-ES", name: "subscription name", description: "subscription description" },
    { locale: "es-MX", name: "subscription name", description: "subscription description" },
    { locale: "fi", name: "subscription name", description: "subscription description" },
    { locale: "fr-CA", name: "subscription name", description: "subscription description" },
    { locale: "fr-FR", name: "subscription name", description: "subscription description" },
    { locale: "he", name: "subscription name", description: "subscription description" },
    { locale: "hi", name: "subscription name", description: "subscription description" },
    { locale: "hr", name: "subscription name", description: "subscription description" },
    { locale: "hu", name: "subscription name", description: "subscription description" },
    { locale: "id", name: "subscription name", description: "subscription description" },
    { locale: "it", name: "subscription name", description: "subscription description" },
    { locale: "ja", name: "subscription name", description: "subscription description" },
    { locale: "ko", name: "subscription name", description: "subscription description" },
    { locale: "ms", name: "subscription name", description: "subscription description" },
    { locale: "nl-NL", name: "subscription name", description: "subscription description" },
    { locale: "no", name: "subscription name", description: "subscription description" },
    { locale: "pl", name: "subscription name", description: "subscription description" },
    { locale: "pt-BR", name: "subscription name", description: "subscription description" },
    { locale: "pt-PT", name: "subscription name", description: "subscription description" },
    { locale: "ro", name: "subscription name", description: "subscription description" },
    { locale: "ru", name: "subscription name", description: "subscription description" },
    { locale: "sk", name: "subscription name", description: "subscription description" },
    { locale: "sv", name: "subscription name", description: "subscription description" },
    { locale: "th", name: "subscription name", description: "subscription description" },
    { locale: "tr", name: "subscription name", description: "subscription description" },
    { locale: "uk", name: "subscription name", description: "subscription description" },
    { locale: "vi", name: "subscription name", description: "subscription description" },
    { locale: "zh-Hans", name: "subscription name", description: "subscription description" },
    { locale: "zh-Hant", name: "subscription name", description: "subscription description" },
];

const groupLocalizations = [
    { locale: "ar-SA", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "ca", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "cs", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "da", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "de-DE", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "el", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "en-AU", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "en-CA", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "en-GB", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "en-US", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "es-ES", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "es-MX", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "fi", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "fr-CA", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "fr-FR", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "he", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "hi", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "hr", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "hu", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "id", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "it", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "ja", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "ko", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "ms", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "nl-NL", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "no", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "pl", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "pt-BR", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "pt-PT", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "ro", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "ru", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "sk", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "sv", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "th", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "tr", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "uk", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "vi", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "zh-Hans", name: "subscription group name", customAppName: "subscription group name" },
    { locale: "zh-Hant", name: "subscription group name", customAppName: "subscription group name" },
];

// ─── Subscriptions to create ─────────────────────────────────────────────────
const subscriptionsToCreate = [
    {
        createIfMissing: false,
        groupName: "groupName",
        weeklyName: "subscription name",
        weeklyProductId: "subscription_product_id_weekly",
        monthlyName: "subscription name",
        monthlyProductId: "subscription_product_id_monthly",
    },
    {
        createIfMissing: true,
        groupName: "groupName",
        weeklyName: "subscription name",
        weeklyProductId: "subscription_product_id_weekly",
        monthlyName: "subscription name",
        monthlyProductId: "subscription_product_id_monthly",
    },
];

//  ─── DEBUG  ───────────────────────────────────────────────────────────────

async function printAvailablePrices(subscriptionId) {
    let finalList = []
    console.log(`\n🔍 Fetching available price points for subscription ${subscriptionId}...`)
    let nextUrl = `/v1/subscriptions/${subscriptionId}/pricePoints?filter[territory]=FRA&include=territory&limit=200`
    while (nextUrl) {
        const pricePointsResult = await apiRequest("GET", nextUrl)
        console.log(`   pricePointsResult: ${JSON.stringify(pricePointsResult, null, 2)}`)
        finalList = finalList.concat(pricePointsResult.data.map(pp => pp.attributes.customerPrice))
        const nextLink = pricePointsResult.links?.next
        if (nextLink) {
            nextUrl = nextLink.replace(BASE_URL, "")
        } else {
            nextUrl = null
        }
    }
    console.log(`   finalList: ${JSON.stringify(finalList, null, 2)}`);
};

// ─── Main ───────────────────────────────────────────────────────────────────
async function main() {
    console.log("🚀 Starting App Store subscription creation...\n");

    if (!KEY_ID || !ISSUER_ID || !APP_ID) {
        console.error(
            "❌ Missing environment variables. Please set:\n" +
            "   APPSTORE_KEY_ID\n" +
            "   APPSTORE_ISSUER_ID\n" +
            "   APPSTORE_APP_ID\n" +
            "   APPSTORE_PRIVATE_KEY_PATH (optional, defaults to ./AuthKey.p8)"
        );
        process.exit(1);
    }

    for (let i = 0; i < subscriptionsToCreate.length; i++) {
        const sub = subscriptionsToCreate[i];
        console.log(`\n════════════════════════════════════════════════════`);
        console.log(`📋 [${i + 1}/${subscriptionsToCreate.length}] Processing: ${sub.groupName}`);
        console.log(`════════════════════════════════════════════════════`);

        const createIfMissing = sub.createIfMissing !== false; // default to true

        // 1. Create the subscription group
        const groupId = await createSubscriptionGroup(sub.groupName, createIfMissing);

        // 2. Add group localizations
        if (!sub.skipGroupTranslation)
            await addGroupLocalizations(groupId);

        console.log(`\n✅ Subscription group "${sub.groupName}" created with ID: ${groupId} and localizations added.`);

        // 3. Create weekly subscription
        const weeklySubscriptionId = await createSubscription(
            groupId,
            sub.weeklyName,
            sub.weeklyProductId,
            "ONE_WEEK",
            1,
            createIfMissing
        );

        // 4. Add weekly subscription localizations
        if (!sub.skipWeeklyTranslation)
            await addSubscriptionLocalizations(weeklySubscriptionId, weeklyLocalizations);



        // if (sub.weeklyPrice !== null) {
        //     // 5. Set weekly subscription availability
        //     // await setSubscriptionAvailability(weeklySubscriptionId);
        //     // 6. Set weekly subscription price
        //     await setSubscriptionPrice(weeklySubscriptionId, sub.weeklyPrice);
        // }

        // 7. Create monthly subscription
        const monthlySubscriptionId = await createSubscription(
            groupId,
            sub.monthlyName,
            sub.monthlyProductId,
            "ONE_MONTH",
            2,
            createIfMissing

        );

        // 8. Add monthly subscription localizations
        if (!sub.skipMonthlyTranslation)
            await addSubscriptionLocalizations(monthlySubscriptionId, monthlyLocalizations);



        // if (sub.monthlyPrice !== null) {
        //     // 9. Set monthly subscription availability
        //     // await setSubscriptionAvailability(monthlySubscriptionId);
        //     // 10. Set monthly subscription price
        //     await setSubscriptionPrice(monthlySubscriptionId, sub.monthlyPrice);
        // }



        console.log(`\n✅ ${sub.groupName} created successfully!`);
        console.log(`   Group ID:               ${groupId}`);
        console.log(`   Weekly Subscription ID:  ${weeklySubscriptionId}`);
        console.log(`   Monthly Subscription ID: ${monthlySubscriptionId}`);
    }

    console.log(`\n🎉 All ${subscriptionsToCreate.length} subscription groups created successfully!`);
}

main().catch((err) => {
    console.error("\n❌ Fatal error:", err.message);
    process.exit(1);
});
