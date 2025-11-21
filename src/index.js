import 'dotenv/config';
import { MongoClient } from 'mongodb';

const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const dbName = process.env.MONGODB_DB || 'weather';
const collectionName = 'readings';

async function getClient() {
  const client = new MongoClient(uri, { 
    // timeouts to fail fast in dev
    connectTimeoutMS: 10000,
    serverSelectionTimeoutMS: 10000,
  });
  await client.connect();
  return client;
}

async function ensureIndexes(col) {
  await col.createIndex({ city: 1, date: 1 });
}

function randomInRange(min, max) {
  return Math.round((Math.random() * (max - min) + min) * 10) / 10;
}

function generateSeedData({ cities, startDate, days }) {
  const docs = [];
  const start = new Date(startDate);
  for (let d = 0; d < days; d++) {
    const date = new Date(start.getTime() + d * 86400000);
    for (const city of cities) {
      const base = city.baseTemp + 8 * Math.sin((2 * Math.PI * d) / 30); // seasonal wave
      // 3 readings per day at different times
      [6, 14, 22].forEach((hour) => {
        const readingDate = new Date(date);
        readingDate.setUTCHours(hour, 0, 0, 0);
        const temperature = Math.round((base + randomInRange(-3, 3)) * 10) / 10;
        const humidity = Math.min(100, Math.max(15, Math.round(city.baseHumidity + randomInRange(-15, 15))));
        docs.push({
          city: city.name,
          temperature,
          humidity,
          date: readingDate,
        });
      });
    }
  }
  return docs;
}

async function seed(col) {
  const count = await col.estimatedDocumentCount();
  if (count > 0) {
    console.log(`Collection already has ${count} docs. Skipping seed.`);
    return;
  }
  const cities = [
    { name: 'Delhi', baseTemp: 30, baseHumidity: 40 },
    { name: 'Mumbai', baseTemp: 28, baseHumidity: 70 },
    { name: 'Bengaluru', baseTemp: 24, baseHumidity: 60 },
    { name: 'Chennai', baseTemp: 31, baseHumidity: 65 },
  ];
  const docs = generateSeedData({ cities, startDate: '2025-09-01T00:00:00Z', days: 40 });
  const res = await col.insertMany(docs, { ordered: false });
  console.log(`Seeded ${res.insertedCount} weather readings.`);
}

// Aggregation: Average temperature per city
async function avgTemperaturePerCity(col) {
  const pipeline = [
    { $group: { _id: '$city', avgTemp: { $avg: '$temperature' }, samples: { $sum: 1 } } },
    { $project: { _id: 0, city: '$_id', avgTemp: { $round: ['$avgTemp', 2] }, samples: 1 } },
    { $sort: { avgTemp: -1 } },
  ];
  return col.aggregate(pipeline).toArray();
}

// Aggregation: Hottest days overall (top N days by max recorded temp)
async function hottestDaysOverall(col, topN = 10) {
  const pipeline = [
    { $addFields: { day: { $dateTrunc: { date: '$date', unit: 'day' } } } },
    { $sort: { temperature: -1 } },
    { $group: {
        _id: '$day',
        maxTemp: { $first: '$temperature' },
        city: { $first: '$city' },
        date: { $first: '$date' }
    } },
    { $project: { _id: 0, day: '$_id', maxTemp: 1, city: 1, date: 1 } },
    { $sort: { maxTemp: -1, day: -1 } },
    { $limit: topN },
  ];
  return col.aggregate(pipeline).toArray();
}

// Aggregation: Hottest day per city
async function hottestDayPerCity(col) {
  const pipeline = [
    { $addFields: { day: { $dateTrunc: { date: '$date', unit: 'day' } } } },
    { $sort: { temperature: -1 } },
    { $group: {
        _id: { city: '$city', day: '$day' },
        topTemp: { $first: '$temperature' },
        topDate: { $first: '$date' }
    } },
    { $sort: { 'topTemp': -1 } },
    { $group: {
        _id: '$_id.city',
        day: { $first: '$_id.day' },
        maxTemp: { $first: '$topTemp' },
        date: { $first: '$topDate' }
    } },
    { $project: { _id: 0, city: '$_id', day: 1, maxTemp: 1, date: 1 } },
    { $sort: { city: 1 } }
  ];
  return col.aggregate(pipeline).toArray();
}

// Aggregation: Temperature trend (daily avg per city with 7-day moving average)
async function temperatureTrend(col) {
  const pipeline = [
    { $addFields: { day: { $dateTrunc: { date: '$date', unit: 'day' } } } },
    { $group: { _id: { city: '$city', day: '$day' }, avgTemp: { $avg: '$temperature' } } },
    { $sort: { '_id.city': 1, '_id.day': 1 } },
    { $setWindowFields: {
        partitionBy: '$_id.city',
        sortBy: { '_id.day': 1 },
        output: {
          ma7: { $avg: '$avgTemp', window: { range: [-6, 0], unit: 'day' } }
        }
    } },
    { $project: { _id: 0, city: '$_id.city', day: '$_id.day', avgTemp: { $round: ['$avgTemp', 2] }, ma7: { $round: ['$ma7', 2] } } }
  ];
  return col.aggregate(pipeline).toArray();
}

async function main() {
  const client = await getClient();
  try {
    const db = client.db(dbName);
    const col = db.collection(collectionName);
    await ensureIndexes(col);

    if (process.argv.includes('--seed')) {
      await seed(col);
    }

    console.log('\nAverage temperature per city:');
    const avg = await avgTemperaturePerCity(col);
    console.table(avg);

    console.log('\nTop 10 hottest days overall:');
    const topDays = await hottestDaysOverall(col, 10);
    console.table(topDays.map(d => ({ day: d.day.toISOString().slice(0,10), city: d.city, maxTemp: d.maxTemp })));

    console.log('\nHottest day per city:');
    const topPerCity = await hottestDayPerCity(col);
    console.table(topPerCity.map(d => ({ city: d.city, day: d.day.toISOString().slice(0,10), maxTemp: d.maxTemp })));

    console.log('\nTemperature trend (daily avg and 7-day MA) - first 20 rows:');
    const trend = await temperatureTrend(col);
    console.table(trend.slice(0, 20).map(t => ({ city: t.city, day: t.day.toISOString().slice(0,10), avgTemp: t.avgTemp, ma7: t.ma7 })));
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}

main();
