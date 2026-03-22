import { homedir } from 'os';
import { join } from 'path';
import fs from 'fs-extra';

const CONFIG_DIR = join(homedir(), '.config', 'i18n-manager');
const CONFIG_FILE = join(CONFIG_DIR, 'config.json');

export async function getConfig() {
    try {
        if (await fs.pathExists(CONFIG_FILE)) {
            return await fs.readJson(CONFIG_FILE);
        }
    } catch (error) {
        console.warn('Could not read config file, using defaults');
    }

    return {
        openai: {
            model: 'gpt-3.5-turbo',
            temperature: 0.3
        },
        languages: ['de', 'en', 'es', 'fr', 'it', 'pt', 'pt-BR', 'ja', 'ro', 'el', 'zh', 'zh-TW', 'pl', 'hi', 'th', 'ko', 'sv', 'da', 'no', 'ru', 'uk', 'cs', 'fi', 'et', 'ar', 'tl', 'tr', 'vi', 'lo', 'zu', 'af'], // , 
    };
}

export async function setConfig(config) {
    await fs.ensureDir(CONFIG_DIR);
    await fs.writeJson(CONFIG_FILE, config, { spaces: 2 });
}