const User = require('./user.model');

/** @typedef {{ id: string, name: string, email: string }} UserRecord */

const userRepository = {
  /**
   * @param {string} id
   * @returns {Promise<UserRecord | null>}
   */
  async findById(id) {
    // An undefined filter value would match arbitrary documents.
    if (typeof id !== 'string' || id === '') return null;
    const document = await User.findOne({ userId: id }).lean();
    if (!document) return null;
    return { id, name: document.name ?? '', email: document.email ?? '' };
  },
};

module.exports = { userRepository };
