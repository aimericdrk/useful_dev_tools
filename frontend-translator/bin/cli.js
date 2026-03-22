#!/usr/bin/env node

import { intro, outro, select, text, confirm, spinner, cancel, isCancel } from '@clack/prompts';
import chalk from 'chalk';
import { TranslationManager } from '../lib/translation-manager.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { existsSync, readdirSync } from 'fs';
import { configDotenv } from 'dotenv';

// Load environment variables from .env file
configDotenv();

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function main() {
    console.clear();

    intro(chalk.cyan.bold('🌍 i18n Translation Manager for .arb files\n'));

    const projectRoot = process.cwd();
    const i18nPath = join(projectRoot, '../', 'lib', 'l10n');

    // Check if l10n directory exists
    if (!existsSync(i18nPath)) {
        console.log(chalk.red('❌ Could not find lib/l10n directory in your project.'));
        console.log(chalk.yellow('💡 Make sure you run this command from your project root.'));
        console.log(chalk.yellow('📁 Expected structure: lib/l10n/app_{language}.arb'));
        process.exit(1);
    }

    // Check for OpenAI API key
    const openaiApiKey = process.env.OPENAI_API_KEY;
    if (!openaiApiKey) {
        console.log(chalk.red('❌ OPENAI_API_KEY environment variable is not set.'));
        console.log(chalk.yellow('💡 Please set your OpenAI API key:'));
        console.log(chalk.cyan('   export OPENAI_API_KEY="your-api-key-here"'));
        process.exit(1);
    }

    const translationManager = new TranslationManager(openaiApiKey, i18nPath);

    try {
        const action = await select({
            message: 'What would you like to do?',
            options: [
                { value: 'add-translation', label: '📝 Add new translation key' },
                { value: 'remove-translation', label: '📝 Remove translation key' },
                { value: 'add-language', label: '🗣️  Add new language' },
                { value: 'update-languages', label: '🔄 Put languages up to date' },
                { value: 'sync-translations', label: '🔄 Sync translations' },
                { value: 'exit', label: '👋 Exit' }
            ]
        });

        if (isCancel(action)) {
            cancel('Operation cancelled.');
            process.exit(0);
        }

        switch (action) {
            case 'add-translation':
                await addNewTranslation(translationManager);
                break;
            case 'remove-translation':
                await removeTranslationKey(translationManager);
                break;
            case 'add-language':
                await addNewLanguage(translationManager);
                break;
            case 'update-languages':
                await updateLanguages(translationManager);
                break;
            case 'sync-translations':
                await syncTranslations(translationManager);
                break;
            case 'exit':
                outro(chalk.green('👋 Goodbye!'));
                process.exit(0);
        }

    } catch (error) {
        console.error(chalk.red('❌ Error:'), error.message);
        process.exit(1);
    }
}

async function removeTranslationKey(translationManager) {
    const key = await text({
        message: 'Enter the translation key:',
        placeholder: 'e.g., editProfile',
        validate(value) {
            if (!value || value.trim().length === 0) {
                return 'Please enter a valid translation key.';
            }
            if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(value.trim())) {
                return 'Key must start with a letter and contain only letters and numbers.';
            }
        }
    });

    if (isCancel(key)) {
        cancel('Operation cancelled.');
        process.exit(0);
    }

    const confirmTranslation = await confirm({
        message: `Remove key "${chalk.cyan(key)}" from every tranlsations ?`
    });

    if (isCancel(confirmTranslation) || !confirmTranslation) {
        cancel('Operation cancelled.');
        process.exit(0);
    }

    const s = spinner();
    s.start('Adding translation to all .arb files...');

    try {
        await translationManager.removeTranslation(key.trim());
        s.stop(chalk.green('✅ Translation added successfully to all .arb files!'));
    } catch (error) {
        s.stop(chalk.red('❌ Failed to add translation'));
        throw error;
    }

    outro(chalk.green('🎉 Translation management complete!'));
}

async function addNewTranslation(translationManager) {
    const key = await text({
        message: 'Enter the translation key:',
        placeholder: 'e.g., editProfile',
        validate(value) {
            if (!value || value.trim().length === 0) {
                return 'Please enter a valid translation key.';
            }
            if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(value.trim())) {
                return 'Key must start with a letter and contain only letters and numbers.';
            }
        }
    });

    if (isCancel(key)) {
        cancel('Operation cancelled.');
        process.exit(0);
    }

    const englishText = await text({
        message: 'Enter the English translation:',
        placeholder: 'e.g., Edit Profile',
        validate(value) {
            if (!value || value.trim().length === 0) {
                return 'Please enter a valid translation text.';
            }
        }
    });

    if (isCancel(englishText)) {
        cancel('Operation cancelled.');
        process.exit(0);
    }

    const confirmTranslation = await confirm({
        message: `Add key "${chalk.cyan(key)}" with English text: "${chalk.yellow(englishText)}"?`
    });

    if (isCancel(confirmTranslation) || !confirmTranslation) {
        cancel('Operation cancelled.');
        process.exit(0);
    }

    const s = spinner();
    s.start('Adding translation to all .arb files...');

    try {
        await translationManager.addTranslation(key.trim(), englishText.trim());
        s.stop(chalk.green('✅ Translation added successfully to all .arb files!'));
    } catch (error) {
        s.stop(chalk.red('❌ Failed to add translation'));
        throw error;
    }

    outro(chalk.green('🎉 Translation management complete!'));
}

async function addNewLanguage(translationManager) {
    const languageCode = await text({
        message: 'Enter the new language code (ISO 639-1):',
        placeholder: 'e.g., ja, ko, ru, ar',
        validate(value) {
            if (!value || value.trim().length === 0) {
                return 'Please enter a language code.';
            }
            if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(value.trim())) {
                return 'Please enter a valid language code (e.g., "ja" or "pt-BR").';
            }
        }
    });

    if (isCancel(languageCode)) {
        cancel('Operation cancelled.');
        process.exit(0);
    }

    const languageName = await text({
        message: 'Enter the language name:',
        placeholder: 'e.g., Japanese, Korean, Russian',
        validate(value) {
            if (!value || value.trim().length === 0) {
                return 'Please enter a language name.';
            }
        }
    });

    if (isCancel(languageName)) {
        cancel('Operation cancelled.');
        process.exit(0);
    }

    const confirmLanguage = await confirm({
        message: `Create ${chalk.cyan(languageName)} (${chalk.yellow(languageCode)}) language file?`
    });

    if (isCancel(confirmLanguage) || !confirmLanguage) {
        cancel('Operation cancelled.');
        process.exit(0);
    }

    const s = spinner();
    s.start(`Creating app_${languageCode}.arb file...`);

    try {
        await translationManager.addLanguage(languageCode.trim(), languageName.trim());
        s.stop(chalk.green(`✅ app_${languageCode}.arb created successfully!`));
    } catch (error) {
        s.stop(chalk.red('❌ Failed to create language file'));
        throw error;
    }

    outro(chalk.green('🎉 Language addition complete!'));
}

async function updateLanguages(translationManager) {
    console.log(chalk.blue('\n🔄 Checking for missing languages...\n'));

    // Get existing languages from files
    const existingLanguages = getExistingLanguages(translationManager.i18nPath);
    const allSupportedLanguages = translationManager.languages;

    // Find missing languages
    const missingLanguages = allSupportedLanguages.filter(lang =>
        !existingLanguages.includes(lang) && lang !== 'en' // Don't include English as it's the source
    );

    if (missingLanguages.length === 0) {
        console.log(chalk.green('✅ All languages are already up to date!'));
        outro(chalk.green('🎉 Language update complete!'));
        return;
    }

    console.log(chalk.yellow(`📊 Found ${missingLanguages.length} missing languages:`));
    missingLanguages.forEach(lang => {
        const langName = translationManager.languageNames[lang] || lang;
        console.log(chalk.cyan(`  • ${langName} (${lang})`));
    });

    const confirmUpdate = await confirm({
        message: `Create ${missingLanguages.length} missing language files?`
    });

    if (isCancel(confirmUpdate) || !confirmUpdate) {
        cancel('Operation cancelled.');
        process.exit(0);
    }

    const s = spinner();
    s.start('Creating missing language files...');

    try {
        // Create missing languages one by one with progress
        let createdCount = 0;
        let failedCount = 0;

        for (const lang of missingLanguages) {
            const langName = translationManager.languageNames[lang] || lang;
            s.message(`Creating ${langName} (${lang})...`);

            try {
                await translationManager.addLanguage(lang, langName);
                createdCount++;
                console.log(chalk.green(`✅ Created ${langName} (${lang})`));
            } catch (error) {
                failedCount++;
                console.log(chalk.red(`❌ Failed to create ${langName} (${lang}): ${error.message}`));
            }
        }

        s.stop(chalk.green(`✅ Language update complete!`));

        if (createdCount > 0) {
            console.log(chalk.green(`🎉 Successfully created ${createdCount} language files!`));
        }
        if (failedCount > 0) {
            console.log(chalk.red(`⚠️  ${failedCount} languages failed to create`));
        }

    } catch (error) {
        s.stop(chalk.red('❌ Language update failed'));
        throw error;
    }

    outro(chalk.green('🎉 Language update complete!'));
}

// Helper function to get existing languages from files
function getExistingLanguages(i18nPath) {
    try {
        const files = readdirSync(i18nPath);
        const languageFiles = files.filter(file => file.startsWith('app_') && file.endsWith('.arb'));
        const languages = languageFiles.map(file => {
            const match = file.match(/app_([a-z]{2}(?:-[A-Z]{2})?)\.arb/);
            return match ? match[1] : null;
        }).filter(Boolean);

        return languages;
    } catch (error) {
        console.error(chalk.red('❌ Error reading language files:'), error.message);
        return [];
    }
}

async function syncTranslations(translationManager) {
    const s = spinner();
    s.start('Syncing translations across all .arb files...');

    try {
        await translationManager.syncTranslations();
        s.stop(chalk.green('✅ .arb files synced successfully!'));
    } catch (error) {
        s.stop(chalk.red('❌ Failed to sync translations'));
        throw error;
    }

    outro(chalk.green('🎉 Translation sync complete!'));
}

// Handle unhandled promise rejections
process.on('unhandledRejection', (error) => {
    console.error(chalk.red('❌ Unhandled error:'), error.message);
    process.exit(1);
});

// Run the CLI
main().catch((error) => {
    console.error(chalk.red('❌ Fatal error:'), error.message);
    process.exit(1);
});