const mongoose = require("mongoose");

async function runTransaction(work) {
  const connection = mongoose.connection;
  if (connection.readyState !== 1) throw new Error("Database is unavailable");

  const session = await connection.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (error) {
    if (error && (error.code === 20 || error.codeName === "IllegalOperation" || /Transaction numbers are only allowed on a replica set member/i.test(error.message || ""))) {
      return work(null);
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

module.exports = { runTransaction };
