const { requestHandler } = require("../server");

module.exports = async (req, res) => {
  await requestHandler(req, res);
};
