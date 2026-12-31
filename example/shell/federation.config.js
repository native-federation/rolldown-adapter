import { fromPackageJson, withNativeFederation } from '@softarc/native-federation/config';

export default withNativeFederation({
  name: 'shell',
  exposes: { './main': './shell/main.jsx' },
  shared: fromPackageJson('package.json', { singleton: true }),
});
