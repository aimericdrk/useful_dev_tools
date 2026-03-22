import OpenAI from 'openai';
import fs from 'fs-extra';
import path from 'path';
import { spinner } from '@clack/prompts';
import chalk from 'chalk';

export class TranslationManager {
    constructor(apiKey, i18nPath) {
        this.openai = new OpenAI({
            apiKey: apiKey,
        });
        this.i18nPath = i18nPath;
        this.translationDelay = 100; // ms between translations
        this.batchSize = 10; // Show progress every N translations
        this.languages = ['de', 'en', 'es', 'fr', 'it', 'pt', 'pt-BR', 'ja', 'ro', 'el', 'zh', 'zh-TW', 'pl', 'hi', 'th', 'ko', 'sv', 'da', 'no', 'ru', 'uk', 'cs', 'fi', 'et', 'ar', 'tl', 'tr', 'vi', 'lo', 'zu', 'af']; // , 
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
                    console.warn(chalk.yellow(`⚠️  Could not translate to ${lang}, using English fallback; error is ${error.message}`));
                    translations[lang] = englishText;
                }
            }
        }

        // Update all language files
        await this.updateLanguageFiles(key, translations);
    }

    async addLanguage(languageCode, languageName) {
        // Add to languages list
        if (!this.languages.includes(languageCode)) {
            this.languages.push(languageCode);
            this.languageNames[languageCode] = languageName;
        }

        // Create language directory
        const langDir = path.join(this.i18nPath, languageCode);
        await fs.ensureDir(langDir);

        // Get English translations as source
        const enFilePath = path.join(this.i18nPath, 'en', 'notification.json');
        const enTranslations = await fs.readJson(enFilePath);

        // Translate all English texts to the new language
        const newTranslations = {};
        for (const [key, text] of Object.entries(enTranslations)) {
            try {
                const translation = await this.translateText(text, languageCode);
                newTranslations[key] = translation;
            } catch (error) {
                console.warn(chalk.yellow(`⚠️  Could not translate "${key}" to ${languageCode}, using English fallback; error is ${error.message}`));
                newTranslations[key] = text;
            }
        }

        // Write the new language file
        const newFilePath = path.join(langDir, 'notification.json');
        await fs.writeJson(newFilePath, newTranslations, { spaces: 2 });

        // Update i18n.types.ts if it exists
        // this is optional, as the code do it by default
        //await this.updateTypesFile();
    }

    async syncTranslations() {
        // Get all translation keys from English (source of truth)
        const enFilePath = path.join(this.i18nPath, 'en', 'notification.json');
        const enTranslations = await fs.readJson(enFilePath);
        const allKeys = Object.keys(enTranslations);

        // Sync each language file
        for (const lang of this.languages) {
            if (lang === 'en') continue;

            const langFilePath = path.join(this.i18nPath, lang, 'notification.json');

            if (await fs.pathExists(langFilePath)) {
                const langTranslations = await fs.readJson(langFilePath);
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
                            console.warn(chalk.yellow(`⚠️  Could not translate "${key}" to ${lang}, using English fallback; error is ${error.message}`));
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

                await fs.writeJson(langFilePath, updatedTranslations, { spaces: 2 });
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
                await fs.writeJson(langFilePath, newTranslations, { spaces: 2 });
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
                    content: `You are a professional translator. Translate the given text to ${languageName}. Maintain the same tone and style. Keep any template variables (like {{VAR_0}}, {{VAR_1}}, etc.) unchanged. Return only the translated text, no explanations.`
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

        return translatedText;
    }

    async updateLanguageFiles(key, translations) {
        for (const lang of this.languages) {
            const langDir = path.join(this.i18nPath, lang);
            const filePath = path.join(langDir, 'notification.json');

            await fs.ensureDir(langDir);

            let translationsData = {};
            if (await fs.pathExists(filePath)) {
                translationsData = await fs.readJson(filePath);
            }

            translationsData[key] = translations[lang];
            await fs.writeJson(filePath, translationsData, { spaces: 2 });
        }
    }

    async updateTypesFile() {
        const typesFilePath = path.join(this.i18nPath, 'i18n.types.ts');

        if (await fs.pathExists(typesFilePath)) {
            // Read the current English file to get all keys
            const enFilePath = path.join(this.i18nPath, 'en', 'notification.json');
            const enTranslations = await fs.readJson(enFilePath);
            const keys = Object.keys(enTranslations);

            // Generate the new types content
            const typesContent = this.generateTypesContent(keys);

            await fs.writeFile(typesFilePath, typesContent);
            console.log(chalk.green('✅ Updated i18n.types.ts'));
        }
    }

    generateTypesContent(keys) {
        const keyDeclarations = keys.map(key => `    "${key}": string;`).join('\n');

        return `/* DO NOT EDIT, file generated by i18n-translation-manager */
                /* eslint-disable */
                /* prettier-ignore */
                import { Path } from "nestjs-i18n";

                /* prettier-ignore */
                export type I18nTranslations = {
                "notification": {
                ${keyDeclarations}
                };
                };

                /* prettier-ignore */
                export type I18nPath = Path<I18nTranslations>;
                `;
    }
}