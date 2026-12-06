import { extractLaunchParams, handleLaunch } from './core/launch-url';

function main() {
  const params = extractLaunchParams();
  handleLaunch(params);
}

main();
