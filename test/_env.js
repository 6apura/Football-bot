// Тести не чіпають справжні дані: окрема тимчасова папка і жодних ключів API
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'football-bot-test-'));
delete process.env.API_FOOTBALL_KEY;
