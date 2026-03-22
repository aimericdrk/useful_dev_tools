import OpenAI from 'openai';
import fs from 'fs-extra';
import path from 'path';
import { spinner } from '@clack/prompts';
import chalk from 'chalk';
import { jsonrepair } from 'jsonrepair';

export class TranslationManager {
    constructor(apiKey, i18nPath) {
        this.openai = new OpenAI({
            apiKey: apiKey,
        });
        this.i18nPath = i18nPath;
        this.translationDelay = 100; // ms between translations
        this.batchSize = 10; // Translate 10 keys at once
        this.languages = ['de', 'en', 'es', 'fr', 'it', 'pt', 'pt-BR', 'ja', 'ro', 'el', 'zh', 'zh-TW', 'pl', 'hi', 'th', 'ko', 'sv', 'da', 'no', 'ru', 'uk', 'cs', 'fi', 'et', 'ar', 'tl', 'tr', 'vi', 'lo', 'zu', 'af'];
        this.languageNames = {
            'de': 'German',
            'en': 'English',
            'es': 'Spanish',
            'fr': 'French',
            'it': 'Italian',
            'pt': 'Portuguese',
            'pt-BR': 'Brazilian Portuguese',
            'ja': 'Japanese',
            'ro': 'Romanian',
            'el': 'Greek',
            'zh': 'Chinese (Simplified)',
            'zh-TW': 'Chinese (Traditional)',
            'pl': 'Polish',
            'hi': 'Hindi',
            'th': 'Thai',
            'ko': 'Korean',
            'sv': 'Swedish',
            'da': 'Danish',
            'no': 'Norwegian',
            'ru': 'Russian',
            'uk': 'Ukrainian',
            'cs': 'Czech',
            'fi': 'Finnish',
            'et': 'Estonian',
            'ar': 'Arabic',
            'tl': 'Tagalog',
            'tr': 'Turkish',
            'vi': 'Vietnamese',
            'lo': 'Lao',
            'zu': 'Zulu',
            'af': 'Afrikaans',
        };
    }

    async addTranslation(key, englishText) {
        const translations = {};

        // Generate translations for all languages
        for (const lang of this.languages) {
            if (lang === 'en') {
                translations[lang] = englishText;
            } else {
                try {
                    const translation = await this.translateText(englishText, lang);
                    translations[lang] = translation;
                } catch (error) {
                    console.warn(chalk.yellow(`⚠️  Could not translate to ${lang}, using English fallback`));
                    translations[lang] = englishText;
                }
            }
        }

        // Update all .arb files
        await this.updateArbFiles(key, translations);
    }

    async removeTranslation(key) {
        console.log(chalk.blue(`🗑️  Removing key "${key}" from all language files...`));

        let removedCount = 0;
        let notFoundCount = 0;

        // Process all languages
        for (const lang of this.languages) {
            const filePath = path.join(this.i18nPath, `app_${lang}.arb`);

            if (await fs.pathExists(filePath)) {
                try {
                    const translations = await this.parseArbFile(filePath);

                    if (translations.hasOwnProperty(key)) {
                        // Remove the key
                        delete translations[key];

                        // Write back the updated file
                        await this.writeArbFile(filePath, translations);
                        removedCount++;
                        console.log(chalk.green(`✅ Removed from ${lang}`));
                    } else {
                        notFoundCount++;
                        console.log(chalk.gray(`ℹ️  Key not found in ${lang}`));
                    }
                } catch (error) {
                    console.warn(chalk.yellow(`⚠️  Error processing ${lang}: ${error.message}`));
                }
            }
        }

        console.log(chalk.blue(`📊 Summary:`));
        console.log(chalk.green(`   ✅ Removed from ${removedCount} language files`));
        console.log(chalk.gray(`   ℹ️  Key not found in ${notFoundCount} language files`));

        if (removedCount > 0) {
            console.log(chalk.green(`🎉 Successfully removed key "${key}" from ${removedCount} languages!`));
            return { success: true, removedFrom: removedCount, notFoundIn: notFoundCount };
        } else {
            console.log(chalk.yellow(`⚠️  Key "${key}" was not found in any language files`));
            return { success: false, removedFrom: 0, notFoundIn: notFoundCount };
        }
    }

    async addLanguage(languageCode, languageName) {
        // Add to languages list
        if (!this.languages.includes(languageCode)) {
            this.languages.push(languageCode);
            this.languageNames[languageCode] = languageName;
        }

        // Get English translations as source
        const enFilePath = path.join(this.i18nPath, `app_en.arb`);
        const enTranslations = await this.parseArbFile(enFilePath);

        if (Object.keys(enTranslations).length === 0) {
            throw new Error('No English translations found to use as source');
        }

        console.log(chalk.blue(`🔄 Translating ${Object.keys(enTranslations).length} keys to ${languageName} (${languageCode})...`));

        // Translate in batches of 10
        const newTranslations = await this.translateInBatches(enTranslations, languageCode, languageName);

        // Write the new .arb file
        const newFilePath = path.join(this.i18nPath, `app_${languageCode}.arb`);
        await this.writeArbFile(newFilePath, newTranslations);

        console.log(chalk.green(`✅ Created app_${languageCode}.arb with ${Object.keys(newTranslations).length} translations`));

        return {
            languageCode,
            languageName,
            keyCount: Object.keys(newTranslations).length
        };
    }

    async translateInBatches(englishTranslations, targetLanguage, languageName) {
        const entries = Object.entries(englishTranslations);
        const totalKeys = entries.length;
        const newTranslations = {};

        console.log(chalk.blue(`🚀 Starting batch translation to ${languageName} (${targetLanguage})...`));
        console.log(chalk.gray(`📊 Total keys: ${totalKeys} | Batch size: ${this.batchSize}`));

        // Process entries in batches of 10
        for (let i = 0; i < entries.length; i += this.batchSize) {
            const batch = entries.slice(i, i + this.batchSize);
            const batchNumber = Math.floor(i / this.batchSize) + 1;
            const totalBatches = Math.ceil(entries.length / this.batchSize);

            console.log(chalk.cyan(`\n📦 Processing batch ${batchNumber}/${totalBatches} (${batch.length} keys)...`));

            try {
                // Translate the entire batch at once
                const batchTranslations = await this.translateBatch(batch, targetLanguage, languageName);

                // Add translations to result
                Object.assign(newTranslations, batchTranslations);

                console.log(chalk.green(`✅ Batch ${batchNumber} completed successfully`));

                // Show progress
                const progress = Math.min((i + this.batchSize) / totalKeys * 100, 100);
                console.log(chalk.gray(`📈 Overall progress: ${Math.round(progress)}% (${Math.min(i + this.batchSize, totalKeys)}/${totalKeys} keys)`));

            } catch (error) {
                console.warn(chalk.yellow(`⚠️  Batch ${batchNumber} failed, falling back to individual translations...`));

                // Fallback: translate each key in the batch individually
                for (const [key, text] of batch) {
                    try {
                        const translation = await this.translateText(text, targetLanguage);
                        newTranslations[key] = translation;
                    } catch (individualError) {
                        console.warn(chalk.yellow(`⚠️  Could not translate "${key}" to ${targetLanguage}, using English fallback`));
                        newTranslations[key] = text;
                    }
                }
            }

            // Add delay between batches to avoid rate limiting
            if (i + this.batchSize < entries.length) {
                console.log(chalk.gray(`⏱️  Waiting ${this.translationDelay}ms before next batch...`));
                await new Promise(resolve => setTimeout(resolve, this.translationDelay));
            }
        }

        return newTranslations;
    }

    async translateBatch(batchEntries, targetLanguage, languageName) {

        // Create a structured prompt for batch translation
        const batchData = Object.fromEntries(batchEntries);

        const prompt = `Please translate these ${batchEntries.length} text entries from English to ${languageName} (${targetLanguage}).

IMPORTANT INSTRUCTIONS:
1. Translate ALL the text values provided in the JSON object below
2. Keep the same JSON structure with the same keys
3. Preserve template variables like {name}, {age}, {reaction} exactly as they are
4. Maintain the same tone and context (formal/informal)
5. Return ONLY the translated JSON object, no additional text
6. If the text is in the correct language do not return an error but return the same text.
7. If you cannot translate something, use "ERROR_PLACEHOLDER" as the value but you have to explain in english why can't you translate you are not allowed to just return ERROR_PLACEHOLDER with no explaination

Input JSON object to translate:
${JSON.stringify(batchData, null, 2)}

Return only the translated JSON object with the same keys and translated values.`;

        const response = await this.openai.chat.completions.create({
            model: "gpt-3.5-turbo",
            messages: [
                {
                    role: "system",
                    content: `You are a professional translator specializing in app localization. Translate the provided JSON object to ${languageName}. Maintain consistency across all translations.`
                },
                {
                    role: "user",
                    content: prompt
                }
            ],
            max_tokens: 2000, // Increased for batch translation
            temperature: 0.3,
        });

        let translatedContent = response.choices[0].message.content.trim();

        // Clean up the response
        translatedContent = this.cleanTranslationResponse(translatedContent);

        // Parse the translated JSON
        let translatedBatch;
        try {
            translatedBatch = JSON.parse(translatedContent);
        } catch (parseError) {
            console.warn(chalk.yellow(`⚠️  Batch response parsing failed, trying to extract JSON...`));
            try {
                // Try to extract JSON from the response
                const jsonMatch = translatedContent.match(/\{[\s\S]*\}/);
                if (jsonMatch) {
                    translatedBatch = JSON.parse(jsonMatch[0]);
                } else {
                    throw new Error('No valid JSON found in response');
                }
            } catch (extractError) {
                throw new Error(`Failed to parse batch translation response: ${extractError.message}`);
            }
        }

        // Validate the batch translation
        const validation = this.validateBatchTranslation(Object.fromEntries(batchEntries), translatedBatch);
        if (!validation.isValid) {
            console.warn(chalk.yellow(`⚠️  Batch validation warnings: ${validation.warnings.join(', ')}`));
        }

        // Check for ERROR_PLACEHOLDER values
        const errorKeys = Object.entries(translatedBatch)
            .filter(([_, value]) => value === 'ERROR_PLACEHOLDER')
            .map(([key, _]) => key);

        if (errorKeys.length > 0) {
            console.warn(chalk.yellow(`⚠️  ${errorKeys.length} translations failed, will use English fallback`));
            // Add English fallback for failed translations
            for (const key of errorKeys) {
                const originalText = batchEntries.find(([k, _]) => k === key)[1];
                translatedBatch[key] = originalText;
            }
        }

        return translatedBatch;
    }

    cleanTranslationResponse(response) {
        // Remove any markdown code blocks
        let cleaned = response.replace(/```json/g, '').replace(/```/g, '');

        // Remove any explanatory text before or after JSON
        const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
            cleaned = jsonMatch[0];
        }

        // Trim whitespace
        cleaned = cleaned.trim();

        return cleaned;
    }

    validateBatchTranslation(original, translated) {
        const validation = {
            isValid: true,
            warnings: [],
            errors: []
        };

        // Check if all keys are present
        const originalKeys = Object.keys(original);
        const translatedKeys = Object.keys(translated);

        if (originalKeys.length !== translatedKeys.length) {
            validation.warnings.push(`Key count mismatch: ${originalKeys.length} vs ${translatedKeys.length}`);
        }

        const missingKeys = originalKeys.filter(key => !translatedKeys.includes(key));
        const extraKeys = translatedKeys.filter(key => !originalKeys.includes(key));

        if (missingKeys.length > 0) {
            validation.errors.push(`Missing keys: ${missingKeys.join(', ')}`);
            validation.isValid = false;
        }

        if (extraKeys.length > 0) {
            validation.warnings.push(`Extra keys: ${extraKeys.join(', ')}`);
        }

        // Check for template variables
        for (const [key, originalValue] of Object.entries(original)) {
            if (translated[key]) {
                const originalVars = originalValue.match(/\{[^}]+\}/g) || [];
                const translatedVars = translated[key].match(/\{[^}]+\}/g) || [];

                if (originalVars.length !== translatedVars.length) {
                    validation.warnings.push(`Template variable count mismatch in "${key}"`);
                }
            }
        }

        return validation;
    }

    async syncTranslations() {
        // Get all translation keys from English (source of truth)
        const enFilePath = path.join(this.i18nPath, `app_en.arb`);
        const enTranslations = await this.parseArbFile(enFilePath);
        const allKeys = Object.keys(enTranslations);

        // Sync each language file
        for (const lang of this.languages) {
            if (lang === 'en') continue;

            const langFilePath = path.join(this.i18nPath, `app_${lang}.arb`);

            if (await fs.pathExists(langFilePath)) {
                const langTranslations = await this.parseArbFile(langFilePath);
                const updatedTranslations = {};

                // Keep existing translations, add missing ones
                for (const key of allKeys) {
                    if (langTranslations[key]) {
                        updatedTranslations[key] = langTranslations[key];
                    } else {
                        // Translate missing key
                        try {
                            const translation = await this.translateText(enTranslations[key], lang);
                            updatedTranslations[key] = translation;
                        } catch (error) {
                            console.warn(chalk.yellow(`⚠️  Could not translate "${key}" to ${lang}, using English fallback`));
                            updatedTranslations[key] = enTranslations[key];
                        }
                    }
                }

                // Remove keys that no longer exist in English
                const validKeys = new Set(allKeys);
                for (const key of Object.keys(langTranslations)) {
                    if (!validKeys.has(key)) {
                        console.log(chalk.blue(`ℹ️  Removing obsolete key "${key}" from ${lang}`));
                    }
                }

                await this.writeArbFile(langFilePath, updatedTranslations);
            } else {
                // Create missing language file
                console.log(chalk.blue(`ℹ️  Creating missing language file for ${lang}`));
                const newTranslations = {};
                for (const [key, text] of Object.entries(enTranslations)) {
                    try {
                        const translation = await this.translateText(text, lang);
                        newTranslations[key] = translation;
                    } catch (error) {
                        newTranslations[key] = text;
                    }
                }
                await this.writeArbFile(langFilePath, newTranslations);
            }
        }
    }

    async translateText(text, targetLanguage) {
        // Handle template variables by preserving them
        const templateVars = [];
        let processedText = text;

        // Extract template variables like {name}, {reaction}, etc.
        const varMatches = text.match(/\{[^}]+\}/g);
        if (varMatches) {
            varMatches.forEach((varMatch, index) => {
                templateVars.push(varMatch);
                processedText = processedText.replace(varMatch, `{{VAR_${index}}}`);
            });
        }

        const languageName = this.languageNames[targetLanguage] || targetLanguage;

        const response = await this.openai.chat.completions.create({
            model: "gpt-3.5-turbo",
            messages: [
                {
                    role: "system",
                    content: `You are a professional translator. Translate the given text to ${languageName}. Maintain the same tone and style. Keep any template variables (like {{VAR_0}}, {{VAR_1}}, etc.) unchanged ( don't add any ). Return only the translated text, no explanations. if the text is in the correct language do not return an error but return the same text. if an error occured return ERROR_PLACEHOLDER as the translation and you have to explain why can't you translate you are not allowed to just return ERROR_PLACEHOLDER with no explaination.`
                },
                {
                    role: "user",
                    content: processedText
                }
            ],
            max_tokens: 1000,
            temperature: 0.3,
        });

        let translatedText = response.choices[0].message.content.trim();

        // Restore template variables
        templateVars.forEach((varMatch, index) => {
            translatedText = translatedText.replace(`{{VAR_${index}}}`, varMatch);
        });

        if (translatedText.includes("ERROR_PLACEHOLDER")) {
            console.error(`An error occured on the translation of ${processedText} to : ${languageName}`);
        }

        return translatedText;
    }

    async updateArbFiles(key, translations) {
        for (const lang of this.languages) {
            const filePath = path.join(this.i18nPath, `app_${lang}.arb`);

            let translationsData = {};
            if (await fs.pathExists(filePath)) {
                translationsData = await this.parseArbFile(filePath);
            }

            translationsData[key] = translations[lang];
            await this.writeArbFile(filePath, translationsData);
        }
    }

    async parseArbFile(filePath) {
        try {
            const content = await fs.readFile(filePath, 'utf-8');

            // First, let's try to understand what's wrong with the JSON
            console.log(chalk.blue(`🔍 Analyzing ${path.basename(filePath)}...`));

            // Try jsonrepair first
            try {
                const repairedJson = jsonrepair(content);
                const parsed = JSON.parse(repairedJson);
                console.log(chalk.green(`✅ Successfully parsed ${path.basename(filePath)} with jsonrepair`));
                return parsed;
            } catch (repairError) {
                console.warn(chalk.yellow(`⚠️  jsonrepair failed: ${repairError.message}`));
            }

            // If jsonrepair fails, let's do a detailed analysis
            console.log(chalk.yellow(`🔍 Detailed analysis of ${path.basename(filePath)}:`));

            // Check for common JSON issues
            const analysis = this.analyzeJsonIssues(content);
            if (analysis.issues.length > 0) {
                console.log(chalk.red(`❌ Found ${analysis.issues.length} issues:`));
                analysis.issues.forEach(issue => {
                    console.log(chalk.red(`  • ${issue}`));
                });
            }

            // Try to fix the issues
            console.log(chalk.blue(`🔧 Attempting to fix issues...`));
            const fixedContent = this.fixJsonIssues(content, analysis);

            try {
                const parsed = JSON.parse(fixedContent);
                console.log(chalk.green(`✅ Successfully fixed and parsed ${path.basename(filePath)}`));
                return parsed;
            } catch (fixError) {
                console.error(chalk.red(`❌ Auto-fix failed: ${fixError.message}`));

                // Show the problematic area
                const errorPos = this.findErrorPosition(fixError.message);
                if (errorPos) {
                    console.log(chalk.yellow(`📍 Error around position ${errorPos}:`));
                    const context = this.showErrorContext(fixedContent, errorPos, 50);
                    console.log(chalk.cyan(context));
                }

                // Fallback: try to extract individual key-value pairs
                console.log(chalk.blue(`🔄 Trying to extract valid key-value pairs...`));
                const extractedData = this.extractValidKeyValues(content);
                if (Object.keys(extractedData).length > 0) {
                    console.log(chalk.green(`✅ Extracted ${Object.keys(extractedData).length} valid key-value pairs`));
                    return extractedData;
                }

                console.error(chalk.red(`❌ All parsing attempts failed for ${path.basename(filePath)}`));
                console.log(chalk.yellow(`💡 Please check the file manually and fix the JSON syntax errors.`));
                return {};
            }
        } catch (error) {
            console.error(chalk.red(`❌ Error reading .arb file ${filePath}:`), error.message);
            return {};
        }
    }

    // Helper method to analyze JSON issues
    analyzeJsonIssues(content) {
        const issues = [];

        try {
            JSON.parse(content);
            return { issues: [], isValid: true };
        } catch (error) {
            // Common JSON issues
            if (error.message.includes('Unexpected token')) {
                issues.push('Unexpected character found');
            }
            if (error.message.includes('Expected', 'after property value')) {
                issues.push('Missing comma or closing bracket after property value');
            }
            if (error.message.includes('Unexpected end of JSON input')) {
                issues.push('Incomplete JSON structure');
            }
            if (error.message.includes('Unexpected string in JSON')) {
                issues.push('Malformed string literal');
            }
            if (content.includes('undefined')) {
                issues.push('Contains "undefined" which is not valid JSON');
            }
            if (content.includes('\\"')) {
                issues.push('Contains improperly escaped quotes');
            }

            // Check for trailing commas
            if (content.match(/,\s*[}\]]/g)) {
                issues.push('Contains trailing commas');
            }

            // Check for unclosed strings
            const stringMatches = content.match(/"([^"\\]|\\.)*"/g);
            if (stringMatches) {
                const expectedStrings = (content.match(/"/g) || []).length;
                if (expectedStrings % 2 !== 0) {
                    issues.push('Unclosed string literals');
                }
            }

            return { issues, isValid: false };
        }
    }

    // Helper method to fix common JSON issues
    fixJsonIssues(content, analysis) {
        let fixed = content;

        // Fix trailing commas
        fixed = fixed.replace(/,\s*}/g, '}');
        fixed = fixed.replace(/,\s*]/g, ']');

        // Fix undefined values
        fixed = fixed.replace(/:\s*undefined/g, ': null');

        // Fix unescaped quotes in URLs (common issue)
        fixed = fixed.replace(/(https?:\/\/[^"']+)"([^"']*")/g, '$1\\"$2');

        // Fix control characters in strings
        fixed = fixed.replace(/[\x00-\x1F\x7F-\x9F]/g, '');

        // Fix multiple consecutive commas
        fixed = fixed.replace(/,+/g, ',');

        // Fix missing commas between properties
        fixed = fixed.replace(/}"(\w+)":/g, '},"$1":');
        fixed = fixed.replace(/}"(\w+)":/g, '},"$1":');

        return fixed;
    }

    // Helper method to find error position from error message
    findErrorPosition(errorMessage) {
        const match = errorMessage.match(/position (\d+)/);
        return match ? parseInt(match[1]) : null;
    }

    // Helper method to show error context
    showErrorContext(content, position, contextSize = 30) {
        const start = Math.max(0, position - contextSize);
        const end = Math.min(content.length, position + contextSize);
        const context = content.substring(start, end);
        const pointer = ' '.repeat(Math.min(contextSize, position - start)) + '^';

        return `${context}\n${pointer}\nPosition: ${position}`;
    }

    // Helper method to extract valid key-value pairs manually
    extractValidKeyValues(content) {
        const result = {};
        const keyValueRegex = /"([^"]+)"\s*:\s*"([^"]*)"/g;
        let match;

        while ((match = keyValueRegex.exec(content)) !== null) {
            try {
                const key = match[1];
                let value = match[2];

                // Clean up the value
                value = value.replace(/\\"/g, '"').replace(/\\\\/g, '\\');

                result[key] = value;
            } catch (error) {
                console.warn(chalk.yellow(`⚠️  Skipping invalid key-value pair: ${match[0]}`));
            }
        }

        return result;
    }

    async writeArbFile(filePath, translations) {
        try {
            // Sort keys alphabetically for consistency
            const sortedTranslations = {};
            Object.keys(translations).sort().forEach(key => {
                sortedTranslations[key] = translations[key].replace(/\\n/g, '\n').replace(/\{\{VAR_0\}\}/g, '');
            });

            // Format as pretty JSON with proper indentation
            const content = JSON.stringify(sortedTranslations, null, 2);
            await fs.writeFile(filePath, content, 'utf-8');
        } catch (error) {
            console.error(chalk.red(`❌ Error writing .arb file ${filePath}:`), error.message);
            throw error;
        }
    }
}