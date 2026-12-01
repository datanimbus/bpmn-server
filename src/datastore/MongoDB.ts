/*
Ported to the MongoDB Node.js driver 6/7 API: every collection call returns a promise (the callback forms were removed in driver 5),
collection.update() is gone (updateOne / updateMany), ObjectID is ObjectId, and MongoClient takes no useUnifiedTopology option.
Return values keep the shape the callers already get: insert -> number inserted, update -> number matched, remove -> the delete result.
*/
// driver 3 returned { result: { n, ok }, deletedCount, ... } from a delete; keep those fields for the callers of
// DataStore.deleteInstances / InstanceLocker.release / API.deleteInstances (deletedCount is the only one driver 7 still returns)
function legacyDeleteResult(r) {
    return { result: { n: r.deletedCount, ok: 1 }, deletedCount: r.deletedCount };
}

class MongoDB {
    client;
    dbConfig;
    logger;
    operation;
    constructor(dbConfig,logger) {
        this.dbConfig = dbConfig;
        this.logger = logger;

    }
    profilerStart(operation) {
        if (process.env.ENABLE_PROFILER === 'true')
            console.time(operation);
        this.operation=operation;
    }
    profilerEnd() {
        if (process.env.ENABLE_PROFILER === 'true')
            console.timeEnd(this.operation);

    }
    async getClient() {

        if (this.client == null) {
            this.client = await this.connect();
        }
        return this.client;
    }
    async find( dbName, collName, qry, projection=null,sort=null) {

        var client = await this.getClient();

        const db = client.db(dbName);
        const collection = db.collection(collName);

        let cursor;
        this.profilerStart('>mongo.find:'+collName);
        if (projection)
            cursor = collection.find(qry).project(projection);
        else if (sort)
            cursor = collection.find(qry).sort(sort);
        else
            cursor = collection.find(qry);

        this.profilerEnd();
        return await cursor.toArray();
    }

    // db.collection.createIndex( { "a.loc": 1, "a.qty": 1 }, { unique: true } )

    async createIndex(dbName, collName, index, unique = {} ) {
        var client = await this.getClient();

        const db = client.db(dbName);
        const collection = db.collection(collName);

        try {
            const result = await collection.createIndex(index, unique);
            console.log('index named "'+result+'" was created for collection "'+collName+'"');
            return result;
        }
        catch (err) {
            if (err.code==85)
                console.log('index for '+JSON.stringify(index)+' already exists for collection "'+collName+'"' );
            else
                console.log('error',err);
            return null;
        }

    }
    async insert(dbName, collName, docs) {

        var client = await this.getClient();

        // Get the documents collection
        const db = client.db(dbName);
        const collection = db.collection(collName);
        // Insert some documents

        this.profilerStart('>mongo.insert:'+collName);
        try {
            const result = await collection.insertMany(docs);
            return result.insertedCount;
        }
        finally {
            this.profilerEnd();
        }

    }

    async update(dbName, collName, query, updateObject, options = {}) {

        var client = await this.getClient();

        // Get the documents collection
        const db = client.db(dbName);
        const collection = db.collection(collName);
        // Insert some documents
        this.profilerStart('>mongo.update:'+collName);
        try {
            const result = await collection.updateOne(query, updateObject, options);
            const n = result.matchedCount + result.upsertedCount; // driver 3 reported n = matched or upserted
            this.logger.log(" updated " + n );
            return n;
        }
        finally {
            this.profilerEnd();
        }
    }
    async update2(dbName, collName, query, updateObject, options: any = {}) {

        var client = await this.getClient();

        // Get the documents collection
        const db = client.db(dbName);
        const collection = db.collection(collName);
        // collection.update() was removed from the driver: it updated one document unless options.multi was set
        const { multi, ...updateOptions } = options;
        const hasOperators = Object.keys(updateObject || {}).some((k) => k.startsWith('$'));
        this.profilerStart('>mongo.update:'+collName);
        try {
            const result = multi
                ? await collection.updateMany(query, updateObject, updateOptions)
                : (hasOperators
                    ? await collection.updateOne(query, updateObject, updateOptions)
                    : await collection.replaceOne(query, updateObject, updateOptions)); // a document without operators replaces, as before
            const n = result.matchedCount + result.upsertedCount;
            this.logger.log(" updated " + n);
            return n;
        }
        finally {
            this.profilerEnd();
        }
    }

    async remove(dbName, collName, query) {

        var client = await this.getClient();

        // Get the documents collection
        const db = client.db(dbName);
        const collection = db.collection(collName);
        // Insert some documents

        this.profilerStart('>mongo.remove:'+collName);
        try {
            const result = await collection.deleteMany(query);
            this.logger.log("remove done for  " + result.deletedCount + " docs in " + collName);
            return legacyDeleteResult(result);
        }
        catch (err) {
            this.logger.log("error " + err);
            throw err;
        }
        finally {
            this.profilerEnd();
        }
    }

    async removeById(dbName,collName,id) {

        var client = await this.getClient();

        // Get the documents collection
        const db = client.db(dbName);
        const collection = db.collection(collName);
        // Insert some documents

        const MongoDb = require('mongodb');
        const _id = new MongoDb.ObjectId(id);
        try {
            const result = await collection.deleteOne({ _id: _id });
            this.logger.log("remove done for " + id + " >" + result.deletedCount );
            return legacyDeleteResult(result);
        }
        catch (err) {
            this.logger.log("error " + err);
            throw err;
        }
    }

    async connect() {
        const MongoClient = require('mongodb').MongoClient;

        const client = new MongoClient(this.dbConfig.db_url);

        try {
            // Use connect method to connect to the Server
            await client.connect();
            return client;
        }
        catch (err) {
            await client.close().catch(() => { });
            throw err;
        }
    }
}

export  { MongoDB };
