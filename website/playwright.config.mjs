import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir:'./e2e',fullyParallel:false,workers:1,use:{baseURL:'http://localhost:4321',channel:'chrome',headless:true},webServer:{command:'npm start',url:'http://localhost:4321',reuseExistingServer:true},reporter:'list' });
