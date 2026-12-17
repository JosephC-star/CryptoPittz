export const WRAPPED_EGLD = 'WEGLD-bd4d79';
export const EGLD_WRAPPER = 'erd1qqqqqqqqqqqqqpgqvc7gdl0p4s97guh498wgz75k8sav6sjfjlwqh679jy';
export const WRAPPER_CODE_HASH = 'tqi9WZfp6eHSWSRS6/yMuc0cFLdyhmFrQuKpz09f4ac=';
export function isWrappingPair(input, output) {
  return (input === 'EGLD' && output === WRAPPED_EGLD) ||
    (input === WRAPPED_EGLD && output === 'EGLD');
}
export function wrappingQuote(input, output, amount) {
  if (!isWrappingPair(input, output) || !/^[1-9]\d{0,39}$/.test(amount)) {
    throw Error('Choose EGLD and WEGLD and enter a positive amount.');
  }
  return {
    kind: 'wrap', amount_in: amount, net_amount_out: amount,
    estimated_gas: '10000000', fee_amount: '0', fee_token: WRAPPED_EGLD,
    estimated_tx_fee_egld: '10000000000000000',
    route: {token_in: input, token_out: output, hops: []},
  };
}
export function validateWrappingQuote(q, input, output, amount) {
  const expected = wrappingQuote(input, output, amount);
  if (JSON.stringify(q) !== JSON.stringify(expected)) throw Error('Wrapping details changed. Review again.');
  return q;
}
