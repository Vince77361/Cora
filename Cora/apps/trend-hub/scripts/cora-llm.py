# -*- coding: utf-8 -*-
"""Local bridge. Credentials and model routing stay in llmgw."""
import json
import os
import sys
from llmgw import ask, list_models, resolve


def provider_options(provider, output_format):
    # The Cora test route does not spend output tokens on DeepSeek thinking.
    # Only enable provider JSON mode for a known compatible provider; never upgrade or retry.
    if output_format not in ('text', 'json'):
        raise ValueError('Unknown output format')
    if provider == 'deepseek':
        options = {'extra_body': {'thinking': {'type': 'disabled'}}}
        if output_format == 'json':
            options['response_format'] = {'type': 'json_object'}
        return options
    return {}


def main():
    request = json.load(sys.stdin)
    tier = os.environ.get('CORA_LLM_TIER', 'test')
    if tier not in ('test', 'quality'):
        raise ValueError('CORA_LLM_TIER must be test or quality')
    # Dedicated routes preserve every other project's model settings.
    provider, model = resolve(task='cora_' + tier)
    if model not in list_models(provider):
        raise RuntimeError('Configured Cora model unavailable; no automatic upgrade')
    answer = ask(request['prompt'], provider=provider, model=model,
                 system=request['system'], max_tokens=6000, temperature=0,
                 cache=True, retries=0, tag='cora-' + tier,
                 **provider_options(provider, request.get('format', 'text')))
    if request.get('format') == 'json':
        try:
            json.loads(answer.strip().removeprefix('```json').removesuffix('```').strip())
        except (ValueError, TypeError):
            # A response was received even though its content cannot be used.
            # Do not emit the malformed answer or invent a charge amount.
            print(json.dumps({'errorCode': 'AI_OUTPUT_FORMAT',
                              'provider': provider, 'model': model, 'cost': None}))
            return
    print(json.dumps({'text': answer, 'provider': provider, 'model': model,
                      'tier': tier, 'cost': None}, ensure_ascii=False))


if __name__ == '__main__':
    main()
