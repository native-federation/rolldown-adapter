import { fromPackageJson, withNativeFederation } from '@softarc/native-federation/config';

export default withNativeFederation({
  name: 'remote',
  exposes: { './widget': './remote/widget.jsx' },
  shared: fromPackageJson('package.json', { singleton: true }),
});
