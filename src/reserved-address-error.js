'use strict'

const whoops = require('whoops')

const CODE = 'ERESERVEDADDRESSRANGE'

const ReservedAddressRangeError = whoops('ReservedAddressRangeError', {
  message: ({ url }) =>
    `The url \`${url}\` is not resolving to unicast IP address`,
  code: CODE
})

module.exports = ReservedAddressRangeError
module.exports.CODE = CODE
