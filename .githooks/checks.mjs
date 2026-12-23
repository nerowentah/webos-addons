const crate = 'DevMode-Companion/native/Cargo.toml';
const deps = ['YT-X/node_modules'];

export default {
  preCommit: [
    {
      name: 'prettier',
      files: true,
      needs: ['YT-X/node_modules/prettier/bin/prettier.cjs'],
      run: [
        'node',
        'YT-X/node_modules/prettier/bin/prettier.cjs',
        '--check',
        '--ignore-unknown'
      ]
    },
    {
      name: 'workflow size',
      when: /^\.github\/workflows\/.*\.ya?ml$/,
      files: true,
      run: ['node', '.githooks/check-workflow-size.mjs']
    },
    {
      name: 'eslint (YT-X)',
      when: /^YT-X\/.*\.(ts|mts|cts|js|mjs)$/,
      files: true,
      cwd: 'YT-X',
      needs: deps,
      run: [
        'node',
        'node_modules/eslint/bin/eslint.js',
        '--max-warnings',
        '0',
        '--no-warn-ignored'
      ]
    },
    {
      name: 'stylelint (YT-X)',
      when: /^YT-X\/src\/.*\.css$/,
      files: true,
      cwd: 'YT-X',
      needs: deps,
      run: ['node', 'node_modules/stylelint/bin/stylelint.mjs']
    },
    {
      name: 'syntax (DevMode-Companion)',
      when: /^DevMode-Companion\/(app|service)\/.*\.js$/,
      unless: /node_modules\//,
      files: true,
      each: true,
      run: ['node', '--check']
    },
    {
      name: 'rustfmt',
      when: /\.rs$/,
      files: true,
      run: ['rustfmt', '--check', '--edition', '2021']
    },
    {
      // SC3045: the TV's shell supports `ulimit -v`.
      name: 'shellcheck',
      when: /^DevMode-Companion\/native\/init\//,
      files: true,
      run: ['shellcheck', '-s', 'sh', '-e', 'SC3045']
    },
    {
      name: 'YT-X tests',
      when: /^YT-X\/(?!.*\.md$)/,
      cwd: 'YT-X',
      needs: deps,
      run: ['npm', 'test']
    },
    {
      name: 'YT-X UI text',
      when: /^YT-X\/src\//,
      cwd: 'YT-X',
      needs: deps,
      run: ['npm', 'run', 'check:text']
    },
    {
      name: 'service tests',
      when: /^DevMode-Companion\/service\//,
      cwd: 'DevMode-Companion/service',
      run: ['node', '--test']
    },
    {
      name: 'cargo test',
      when: /^DevMode-Companion\/native\//,
      run: ['cargo', 'test', '--locked', '--manifest-path', crate]
    }
  ],
  prePush: [
    {
      name: 'YT-X type-check',
      cwd: 'YT-X',
      needs: deps,
      run: ['npm', 'run', 'type-check']
    },
    {
      name: 'cargo clippy',
      run: [
        'cargo',
        'clippy',
        '--locked',
        '--manifest-path',
        crate,
        '--all-targets',
        '--',
        '-D',
        'warnings'
      ]
    }
  ]
};
