package com.github.mephisto_nox.radar_pulse_vis.receiver;

import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.data.redis.health.DataRedisHealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;

@Configuration(proxyBeanMethods = false)
class RedisHealthContributorConfiguration {
    @Bean
    @ConditionalOnMissingBean(name = {"redisHealthContributor", "redisHealthIndicator"})
    DataRedisHealthIndicator redisHealthIndicator(RedisConnectionFactory connectionFactory) {
        return new DataRedisHealthIndicator(connectionFactory);
    }
}
