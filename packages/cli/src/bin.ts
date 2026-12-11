#!/usr/bin/env node
import { supervisedStatusOf } from './supervision/index.ts';

process.exit(await supervisedStatusOf(process.argv.slice(2)));
